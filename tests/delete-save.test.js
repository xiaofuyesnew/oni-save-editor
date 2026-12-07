import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { deleteSaveFolder } from '../src/delete-save.js';
import { inspectSaveFolder, withinFolder } from '../src/save-folders.js';
import { discoverSaves } from '../src/saves.js';
import { createApp } from '../src/server.js';
import { parseDocument } from '../src/parser.js';
import { describeDuplicants } from '../src/duplicants.js';

function headerBytes(name) {
  const info = Buffer.from(JSON.stringify({ baseName: name, numberOfCycles: 1, numberOfDuplicants: 3 }));
  const prefix = Buffer.alloc(16); prefix.writeUInt32LE(info.length, 4); prefix.writeUInt32LE(1, 8);
  return Buffer.concat([prefix, info]);
}
async function fixture(t, bytes = headerBytes('删除测试')) {
  const directory = await fs.mkdtemp(join(tmpdir(), 'oni-delete-folder-test-'));
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const path = join(directory, '殖民地');
  const sibling = join(directory, '殖民地-保留');
  await fs.mkdir(join(path, 'auto_save'), { recursive: true });
  await fs.mkdir(sibling);
  const save = join(path, '殖民地.sav'), auto = join(path, 'auto_save', 'Cycle 1.sav');
  await fs.writeFile(save, bytes); await fs.writeFile(auto, bytes);
  await fs.writeFile(`${save}.bak`, bytes); await fs.writeFile(`${save}.old.bak`, bytes);
  await fs.writeFile(join(path, 'metadata.json'), '{}');
  await fs.writeFile(join(sibling, '保留.sav'), bytes);
  await fs.writeFile(join(directory, 'loose.sav'), bytes);
  const discover = () => discoverSaves({ roots: [directory], customRoot: directory });
  const describe = async () => ({ id: 'folder', name: basename(path), path, root: directory, ...await inspectSaveFolder(path, directory) });
  return { directory, path, sibling, save, auto, bytes, discover, describe, entry: await describe() };
}
async function appFixture(t, options = {}, bytes) {
  const files = await fixture(t, bytes);
  const app = createApp({ discover: files.discover, logError: () => {}, ...options });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }));
  const url = `http://127.0.0.1:${app.address().port}`;
  const post = (route, body, headers = {}) => fetch(`${url}/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const list = async () => (await fetch(`${url}/api/saves`)).json();
  return { ...files, url, post, list };
}

test('folder deletion removes manual saves, autosaves, backups and metadata while preserving sibling folders and the container', async t => {
  const { directory, path, sibling, bytes, entry } = await fixture(t);
  assert.equal(entry.fileCount, 5); assert.equal(entry.saveCount, 2); assert.equal(entry.backupCount, 2);
  const deleted = await deleteSaveFolder(entry, entry.revision);
  assert.equal(deleted.path, path); assert.equal(deleted.fileCount, 5);
  await assert.rejects(fs.stat(path), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(join(sibling, '保留.sav')), bytes);
  assert.deepEqual(await fs.readFile(join(directory, 'loose.sav')), bytes);
});

test('discovery groups each colony and its auto_save under a single folder and excludes shared roots from deletion', async t => {
  const { directory, path, auto, discover } = await fixture(t);
  const { saves, folders } = await discover();
  assert.equal(folders.length, 2);
  const folder = folders.find(f => f.path === path);
  assert.equal(saves.find(s => s.path === auto).folderId, folder.id);
  assert.equal(saves.filter(s => s.folderId === folder.id).length, 2);
  assert.equal(saves.find(s => s.path === join(directory, 'loose.sav')).folderId, null);
  assert.ok(folders.every(f => f.path !== directory && basename(f.path) !== 'auto_save'));
});

test('discovery distinguishes local colonies and same-name cloud colonies across Steam accounts', async t => {
  const { directory, bytes } = await fixture(t);
  const local = join(directory, 'save_files', '同名殖民地');
  const cloud = join(directory, 'cloud_save_files');
  for (const path of [local, join(cloud, '12345', '同名殖民地'), join(cloud, '67890', '同名殖民地')]) {
    await fs.mkdir(join(path, 'auto_save'), { recursive: true });
    await fs.writeFile(join(path, '同名殖民地.sav'), bytes);
    await fs.writeFile(join(path, 'auto_save', 'Cycle.sav'), bytes);
  }
  await fs.writeFile(join(directory, 'save_files', 'legacy.sav'), bytes);
  const result = await discoverSaves({ roots: [directory], customRoot: directory });
  assert.equal(result.folders.length, 3);
  assert.equal(new Set(result.folders.map(f => f.id)).size, 3);
  assert.deepEqual(result.folders.map(f => f.source).sort(), ['云存档', '云存档', '本地'].sort());
  for (const folder of result.folders) assert.equal(result.saves.filter(s => s.folderId === folder.id).length, 2);
  assert.ok(result.folders.every(f => !['save_files', 'cloud_save_files', '12345', '67890', 'auto_save'].includes(basename(f.path))));
  // Directly configured shared containers use the same boundaries.
  const direct = await discoverSaves({ roots: [cloud], customRoot: cloud });
  assert.equal(direct.folders.length, 2);
});

test('folder deletion rejects missing revisions, root directories, outside targets, and substituted paths', async t => {
  const { directory, path, sibling, entry } = await fixture(t);
  for (const revision of [undefined, '', 'forged']) await assert.rejects(deleteSaveFolder(entry, revision), { status: 409 });
  for (const unsafe of [directory, dirname(directory), join(path, 'auto_save')]) {
    await assert.rejects(deleteSaveFolder({ ...entry, path: unsafe }, entry.revision), { status: 409 });
  }
  await assert.rejects(deleteSaveFolder(entry, entry.revision, { ...fs, realpath: async value => value === path ? sibling : value }), { status: 409 });
  assert.ok(withinFolder(directory, path)); assert.ok(!withinFolder(path, sibling));
  assert.ok((await fs.stat(path)).isDirectory());
});

test('links inside a colony cannot lead deletion into another folder', async t => {
  const { path, sibling, bytes, entry } = await fixture(t);
  await fs.symlink(sibling, join(path, 'linked-colony'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(deleteSaveFolder(entry, entry.revision), { status: 409 });
  assert.deepEqual(await fs.readFile(join(sibling, '保留.sav')), bytes);
});

test('folder revisions include backups, new files, removed files and updates between verification passes', async t => {
  const { path, save, entry, describe } = await fixture(t);
  await fs.appendFile(`${save}.bak`, 'updated');
  await assert.rejects(deleteSaveFolder(entry, entry.revision), { status: 409 });
  let latest = await describe();
  await fs.writeFile(join(path, 'new-file.txt'), 'new');
  await assert.rejects(deleteSaveFolder(latest, latest.revision), { status: 409 });
  latest = await describe(); await fs.unlink(join(path, 'new-file.txt'));
  await assert.rejects(deleteSaveFolder(latest, latest.revision), { status: 409 });
  latest = await describe(); let checks = 0;
  await assert.rejects(deleteSaveFolder(latest, latest.revision, { ...fs, realpath: async value => {
    if (value === path && ++checks === 2) await fs.appendFile(save, 'game update');
    return fs.realpath(value);
  } }), { status: 409 });
  assert.ok((await fs.stat(path)).isDirectory());
});

test('folder deletion reports permission and busy errors and permits retry without an application lock', async t => {
  const { path, save, bytes, entry } = await fixture(t);
  for (const [code, status] of [['EPERM', 403], ['EACCES', 403], ['EBUSY', 423]]) {
    await assert.rejects(deleteSaveFolder(entry, entry.revision, { ...fs, rm: async target => {
      throw Object.assign(new Error('injected'), { code, syscall: 'rmdir', path: target });
    } }), error => {
      assert.equal(error.status, status);
      assert.ok(error.message.includes(code) && error.message.includes('rmdir') && error.message.includes(path));
      assert.match(error.message, /yarn start.*node\.exe/s); return true;
    });
    assert.deepEqual(await fs.readFile(save), bytes);
  }
  await deleteSaveFolder(entry, entry.revision);
});

test('HTTP accepts only a listed folder ID, ignores supplied paths and disables the old single-file endpoint', async t => {
  const { path, sibling, bytes, post, list } = await appFixture(t);
  const listing = await list(), folder = listing.folders.find(f => f.path === path);
  assert.equal((await post('delete-save', { id: listing.saves[0].id, revision: listing.saves[0].revision })).status, 404);
  assert.equal((await post('delete-save-folder', { id: listing.saves[0].id, revision: folder.revision })).status, 404);
  assert.equal((await post('delete-save-folder', { path, revision: folder.revision })).status, 404);
  assert.equal((await post('delete-save-folder', { id: folder.id })).status, 409);
  assert.equal((await post('delete-save-folder', { id: folder.id, revision: folder.revision }, { Origin: 'https://example.com' })).status, 403);
  const response = await post('delete-save-folder', { id: folder.id, revision: folder.revision, path: sibling, root: dirname(sibling) });
  assert.equal(response.status, 200); assert.equal((await response.json()).deleted.path, path);
  assert.deepEqual(await fs.readFile(join(sibling, '保留.sav')), bytes);
  const next = await list(); assert.equal(next.folders.length, 1);
  assert.ok(next.saves.every(s => !withinFolder(path, s.path)));
  assert.equal((await post('delete-save-folder', { id: folder.id, revision: folder.revision })).status, 404);
});

test('HTTP stale confirmations cannot delete an updated folder after list refresh', async t => {
  const { path, save, post, list } = await appFixture(t);
  const old = (await list()).folders.find(f => f.path === path);
  await fs.appendFile(`${save}.bak`, 'new backup version');
  assert.equal((await post('delete-save-folder', { id: old.id, revision: old.revision })).status, 409);
  const latest = (await list()).folders.find(f => f.id === old.id);
  assert.notEqual(latest.revision, old.revision);
  assert.equal((await post('delete-save-folder', { id: old.id, revision: old.revision })).status, 409);
  assert.equal((await post('delete-save-folder', { id: latest.id, revision: latest.revision })).status, 200);
});

test('HTTP logs errors while releasing the folder lock for retry', async t => {
  const logs = []; let calls = 0;
  const { path, post, list } = await appFixture(t, { logError: (...args) => logs.push(args), deleteFolder: (...args) => deleteSaveFolder(...args, { ...fs, rm: async (target, options) => {
    if (++calls === 1) throw Object.assign(new Error('injected'), { code: 'EPERM', syscall: 'rmdir', path: target });
    return fs.rm(target, options);
  } }) });
  const folder = (await list()).folders.find(f => f.path === path);
  const denied = await post('delete-save-folder', { id: folder.id, revision: folder.revision });
  assert.equal(denied.status, 403); assert.match((await denied.json()).error, /EPERM.*rmdir/s);
  assert.equal(logs.length, 1);
  assert.equal((await post('delete-save-folder', { id: folder.id, revision: folder.revision })).status, 200);
});

test('HTTP preserves missing-folder diagnostics', async t => {
  const { directory, path, post, list } = await appFixture(t);
  const folder = (await list()).folders.find(f => f.path === path);
  assert.ok(withinFolder(directory, path) && path !== directory);
  await fs.rm(path, { recursive: true, force: false });
  const response = await post('delete-save-folder', { id: folder.id, revision: folder.revision });
  assert.equal(response.status, 404);
  const { error } = await response.json();
  assert.match(error, /ENOENT.*lstat.*刷新/s); assert.ok(error.includes(path));
});

const found = (await discoverSaves()).saves;
const reference = process.env.ONI_TEST_SAVE || found.find(s => s.info.numberOfDuplicants === 3 && s.info.numberOfCycles === 0)?.path || found[0]?.path;
test('HTTP folder deletion locks all descendants, retains their sessions for export and leaves another colony usable', { skip: !reference }, async t => {
  let entered, resume; const started = new Promise(resolve => entered = resolve), gate = new Promise(resolve => resume = resolve);
  const original = await fs.readFile(reference);
  const { path, save, auto, sibling, bytes, post, list } = await appFixture(t, { deleteFolder: async (...args) => {
    entered(); await gate; return deleteSaveFolder(...args);
  } }, original);
  const listing = await list(), folder = listing.folders.find(f => f.path === path);
  const first = await (await post('load', { id: listing.saves.find(s => s.path === save).id })).json();
  const second = await (await post('load', { id: listing.saves.find(s => s.path === auto).id })).json();
  const pending = post('delete-save-folder', { id: folder.id, revision: folder.revision }); await started;
  try {
    assert.equal((await post('delete-save-folder', { id: folder.id, revision: folder.revision })).status, 409);
    assert.equal((await post('load', { id: listing.saves.find(s => s.path === auto).id })).status, 409);
    assert.equal((await post('replace', { sessionId: second.sessionId })).status, 409);
    assert.equal((await post('load', { id: listing.saves.find(s => withinFolder(sibling, s.path)).id })).status, 200);
  } finally { resume(); }
  assert.equal((await pending).status, 200);
  await fs.mkdir(path); await fs.writeFile(save, bytes);
  for (const loaded of [first, second]) {
    assert.equal((await post('replace', { sessionId: loaded.sessionId })).status, 409);
    const edits = structuredClone(loaded.duplicants); edits[0].name = '文件夹删除后仍可导出';
    const exported = await post('export', { sessionId: loaded.sessionId, duplicants: edits });
    assert.equal(exported.status, 200);
    assert.equal(describeDuplicants(parseDocument(Buffer.from(await exported.arrayBuffer())).save)[0].name, edits[0].name);
  }
  assert.deepEqual(await fs.readFile(save), bytes);
});

test('HTTP cannot delete a folder while one of its autosaves is being replaced', { skip: !reference }, async t => {
  let entered, resume; const started = new Promise(resolve => entered = resolve), gate = new Promise(resolve => resume = resolve);
  const { path, auto, post, list } = await appFixture(t, { replaceFile: async () => {
    entered(); await gate; throw new Error('injected replacement failure');
  } }, await fs.readFile(reference));
  const listing = await list(), folder = listing.folders.find(f => f.path === path);
  const loaded = await (await post('load', { id: listing.saves.find(s => s.path === auto).id })).json();
  const edits = structuredClone(loaded.duplicants); edits[0].name = '正在替换';
  const pending = post('replace', { sessionId: loaded.sessionId, duplicants: edits }); await started;
  try { assert.equal((await post('delete-save-folder', { id: folder.id, revision: folder.revision })).status, 409); }
  finally { resume(); }
  assert.equal((await pending).status, 400);
  assert.equal((await post('delete-save-folder', { id: folder.id, revision: folder.revision })).status, 200);
});
