import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { replaceSaveFile } from '../src/replace-save.js';
import { createApp } from '../src/server.js';
import { discoverSaves, readSaveHeader } from '../src/saves.js';
import { parseDocument } from '../src/parser.js';
import { describeDuplicants } from '../src/duplicants.js';
import { describeColony } from '../src/progression.js';

async function fixture(t, bytes = Buffer.from('original save')) {
  const directory = await fs.mkdtemp(join(tmpdir(), 'oni-replace-test-'));
  const path = join(directory, '测试殖民地.sav');
  await fs.writeFile(path, bytes);
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await fs.rm(directory, { recursive: true, force: true });
  });
  return { directory, path, bytes };
}
const assertFiles = async (directory, names) => assert.deepEqual((await fs.readdir(directory)).sort(), names.sort());

test('replacement retains the exact source as .bak and installs the output under its original name', async t => {
  const { directory, path, bytes } = await fixture(t);
  const output = Buffer.from('edited save');
  const result = await replaceSaveFile(path, bytes, output);
  assert.deepEqual(await fs.readFile(path), output);
  assert.deepEqual(await fs.readFile(`${path}.bak`), bytes);
  assert.equal(result.backupPath, `${path}.bak`);
  assert.equal(result.archivedBackupPath, null);
  await assertFiles(directory, [basename(path), `${basename(path)}.bak`]);
});

test('repeated replacements preserve earlier backups and make .bak the immediately previous save', async t => {
  const { directory, path, bytes } = await fixture(t);
  const previous = Buffer.from('existing older backup');
  await fs.writeFile(`${path}.bak`, previous);
  const first = Buffer.from('first edit'), second = Buffer.from('second edit');
  const result1 = await replaceSaveFile(path, bytes, first);
  const result2 = await replaceSaveFile(path, first, second);
  assert.deepEqual(await fs.readFile(result1.archivedBackupPath), previous);
  assert.deepEqual(await fs.readFile(result2.archivedBackupPath), bytes);
  assert.deepEqual(await fs.readFile(`${path}.bak`), first);
  assert.deepEqual(await fs.readFile(path), second);
  assert.equal((await fs.readdir(directory)).length, 4);
});

test('a stale source is rejected before any files or backups change', async t => {
  const { directory, path, bytes } = await fixture(t);
  const external = Buffer.from('game updated save');
  await fs.writeFile(path, external);
  await assert.rejects(replaceSaveFile(path, bytes, Buffer.from('edit')), { status: 409 });
  assert.deepEqual(await fs.readFile(path), external);
  await assertFiles(directory, [basename(path)]);
});

test('permission errors identify the operation and path without changing original files or backups', async t => {
  for (const operation of ['open', 'link', 'unlink']) {
    const { directory, path, bytes } = await fixture(t);
    const previous = Buffer.from('older backup');
    await fs.writeFile(`${path}.bak`, previous);
    const operations = { ...fs, async [operation](...args) {
      const denied = operation === 'open' || (operation === 'link' && args[0] === path) || (operation === 'unlink' && args[0] === path);
      if (denied) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM', syscall: operation, path: args[0], ...(operation === 'link' ? { dest: args[1] } : {}) });
      return fs[operation](...args);
    } };
    await assert.rejects(replaceSaveFile(path, bytes, Buffer.from('edited'), operations), error => {
      assert.equal(error.status, 403);
      assert.equal(error.code, 'EPERM');
      assert.match(error.message, new RegExp(`失败操作：${operation}`));
      assert.ok(error.message.includes(path));
      assert.match(error.message, /Windows.*修改.*node\.exe/s);
      return true;
    });
    assert.deepEqual(await fs.readFile(path), bytes);
    assert.deepEqual(await fs.readFile(`${path}.bak`), previous);
    await assertFiles(directory, [basename(path), `${basename(path)}.bak`]);
  }
});

test('a partial staging write fails without touching the source or an existing backup', async t => {
  const { directory, path, bytes } = await fixture(t);
  const backup = Buffer.from('older backup');
  await fs.writeFile(`${path}.bak`, backup);
  const operations = { ...fs, async open(...args) {
    const file = await fs.open(...args);
    return {
      async writeFile(output) { await file.writeFile(output.subarray(0, 2)); throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); },
      sync: () => file.sync(), close: () => file.close(),
    };
  } };
  await assert.rejects(replaceSaveFile(path, bytes, Buffer.from('edit'), operations), /原存档已保留/);
  assert.deepEqual(await fs.readFile(path), bytes);
  assert.deepEqual(await fs.readFile(`${path}.bak`), backup);
  await assertFiles(directory, [basename(path), `${basename(path)}.bak`]);
});

test('failed promotion restores both the original file and the previous backup', async t => {
  const { directory, path, bytes } = await fixture(t);
  const backup = Buffer.from('older backup');
  await fs.writeFile(`${path}.bak`, backup);
  const operations = { ...fs, async link(from, to) {
    if (from.endsWith('.tmp') && to === path) throw new Error('injected promotion failure');
    return fs.link(from, to);
  } };
  await assert.rejects(replaceSaveFile(path, bytes, Buffer.from('edit'), operations), /原存档已保留/);
  assert.deepEqual(await fs.readFile(path), bytes);
  assert.deepEqual(await fs.readFile(`${path}.bak`), backup);
  await assertFiles(directory, [basename(path), `${basename(path)}.bak`]);
});

test('a file created concurrently at the destination is preserved together with the original backup', async t => {
  const { directory, path, bytes } = await fixture(t);
  const external = Buffer.from('concurrent external save');
  const operations = { ...fs, async link(from, to) {
    if (from.endsWith('.tmp') && to === path) await fs.writeFile(path, external, { flag: 'wx' });
    return fs.link(from, to);
  } };
  await assert.rejects(replaceSaveFile(path, bytes, Buffer.from('edit'), operations), /自动恢复未完成.*备份/s);
  assert.deepEqual(await fs.readFile(path), external);
  assert.deepEqual(await fs.readFile(`${path}.bak`), bytes);
  await assertFiles(directory, [basename(path), `${basename(path)}.bak`]);
});

const references = (await discoverSaves()).saves;
const reference = process.env.ONI_TEST_SAVE || references.find(s => s.info.numberOfDuplicants === 3 && s.info.numberOfCycles === 0)?.path || references[0]?.path;
async function appFixture(t, options = {}) {
  const source = await fs.readFile(reference);
  const fixtureData = await fixture(t, source);
  const discover = async () => {
    const stat = await fs.stat(fixtureData.path);
    return { roots: [fixtureData.directory], saves: [{ id: 'fixture', name: basename(fixtureData.path), path: await fs.realpath(fixtureData.path), size: stat.size, modified: stat.mtime.toISOString(), info: await readSaveHeader(fixtureData.path), source: '测试' }] };
  };
  const app = createApp({ discover, ...options });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.close(resolve)));
  const url = `http://127.0.0.1:${app.address().port}`;
  const post = (endpoint, body) => fetch(`${url}/api/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const load = async () => (await post('load', { id: 'fixture' })).json();
  return { ...fixtureData, url, post, load };
}

test('HTTP replacement uses the known source path, returns a fresh session and includes all editor workspaces', { skip: !reference }, async t => {
  const { directory, path, bytes, post, load } = await appFixture(t);
  const loaded = await load();
  const stale = await load();
  const duplicants = structuredClone(loaded.duplicants);
  duplicants[0].name = '替换后的复制人';
  duplicants[0].attributes[0].level = 20;
  const colony = structuredClone(loaded.colony);
  colony.printing = { remainingSeconds: 0, available: true };
  colony.techs.find(tech => tech.id === 'FineDining').complete = true;
  const cap = loaded.duplicantCreation.find(c => c.enabled);
  const additions = [{ id: 'new:replacement', templateId: cap.id, name: '替换时新增的成员' }];
  const geysers = { edits: loaded.geysers.length ? [{ ...loaded.geysers[0], name: '替换后的泉' }] : [] };
  const response = await post('replace', { sessionId: loaded.sessionId, duplicants, duplicantAdditions: additions, colony, geysers, path: join(directory, 'forged-target.sav') });
  assert.equal(response.status, 200, response.status === 200 ? '' : await response.text());
  const next = await response.json();
  assert.notEqual(next.sessionId, loaded.sessionId);
  assert.equal(next.path, path);
  assert.equal(next.filename, basename(path));
  assert.equal(next.replacement.backupPath, `${path}.bak`);
  assert.equal(next.duplicants.length, loaded.duplicants.length + 1);
  assert.equal(next.duplicants[0].name, duplicants[0].name);
  assert.equal(next.colony.printing.available, true);
  if (loaded.geysers.length) assert.equal(next.geysers[0].name, '替换后的泉');
  const installed = await fs.readFile(path);
  const parsed = parseDocument(installed);
  assert.equal(describeDuplicants(parsed.save)[0].name, duplicants[0].name);
  assert.equal(describeColony(parsed.save).printing.remainingSeconds, 0);
  assert.deepEqual(await fs.readFile(`${path}.bak`), bytes);
  assert.equal((await post('replace', { sessionId: stale.sessionId, duplicants })).status, 410);
  const unchangedExport = await post('export', { sessionId: next.sessionId });
  assert.deepEqual(Buffer.from(await unchangedExport.arrayBuffer()), installed);
  const subsequent = structuredClone(next.duplicants);
  subsequent[0].name = '再次替换';
  const second = await post('replace', { sessionId: next.sessionId, duplicants: subsequent });
  assert.equal(second.status, 200);
  const secondData = await second.json();
  assert.deepEqual(await fs.readFile(secondData.replacement.archivedBackupPath), bytes);
  assert.deepEqual(await fs.readFile(`${path}.bak`), installed);
  await assertFiles(directory, [basename(path), `${basename(path)}.bak`, basename(secondData.replacement.archivedBackupPath)]);
});

test('HTTP validates changes, source freshness and uploads before touching files', { skip: !reference }, async t => {
  const { directory, path, bytes, url, post, load } = await appFixture(t);
  const loaded = await load();
  assert.equal((await post('replace', { sessionId: loaded.sessionId })).status, 409);
  const invalid = structuredClone(loaded.duplicants); invalid[0].name = '';
  assert.equal((await post('replace', { sessionId: loaded.sessionId, duplicants: invalid })).status, 400);
  const upload = await fetch(`${url}/api/upload`, { method: 'POST', headers: { 'X-Filename': 'test.sav' }, body: bytes });
  const uploaded = await upload.json();
  assert.equal((await post('replace', { sessionId: uploaded.sessionId, path, duplicants: loaded.duplicants })).status, 400);
  await assertFiles(directory, [basename(path)]);
  const changed = structuredClone(loaded.duplicants); changed[0].name = 'change';
  const external = Buffer.from(bytes); external[0] ^= 1;
  await fs.writeFile(path, external);
  const stale = await post('replace', { sessionId: loaded.sessionId, duplicants: changed });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /重新载入/);
  assert.deepEqual(await fs.readFile(path), external);
  await assertFiles(directory, [basename(path)]);
});

test('HTTP serializes replacements for the same file and releases its lock after failure', { skip: !reference }, async t => {
  let started;
  const entered = new Promise(resolve => started = resolve);
  let resume;
  const gate = new Promise(resolve => resume = resolve);
  let calls = 0;
  const { path, bytes, post, load } = await appFixture(t, { replaceFile: async (...args) => {
    if (++calls === 1) { started(); await gate; throw new Error('injected file failure'); }
    return replaceSaveFile(...args);
  } });
  const first = await load(), second = await load();
  const duplicants = structuredClone(first.duplicants); duplicants[0].name = 'serialized';
  const pending = post('replace', { sessionId: first.sessionId, duplicants });
  await entered;
  try { assert.equal((await post('replace', { sessionId: second.sessionId, duplicants })).status, 409); }
  finally { resume(); }
  assert.equal((await pending).status, 400);
  assert.deepEqual(await fs.readFile(path), bytes);
  assert.equal((await post('replace', { sessionId: first.sessionId, duplicants })).status, 200);
});
