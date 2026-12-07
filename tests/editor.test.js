import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument, writeDocument } from '../src/parser.js';
import { applyEdits, describeDuplicants, findDuplicants } from '../src/duplicants.js';
import { getCatalog } from '../src/catalog.js';
import { discoverSaves } from '../src/saves.js';
import { createApp } from '../src/server.js';

const catalog = getCatalog();
const discovered = await discoverSaves();
const references = process.env.ONI_TEST_SAVE ? [{ path: process.env.ONI_TEST_SAVE, name: '自定义参考存档' }] : [
  discovered.saves[0],
  [...discovered.saves].sort((a, b) => b.size - a.size)[0],
  discovered.saves.find(s => s.info.saveMinorVersion === 37),
].filter((entry, i, entries) => entry && entries.findIndex(e => e?.path === entry.path) === i);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function removeRanges(body, ranges) {
  const parts = [];
  let cursor = 0;
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    parts.push(body.subarray(cursor, range.start));
    cursor = range.end;
  }
  parts.push(body.subarray(cursor));
  return Buffer.concat(parts);
}

test('invalid or truncated binary is rejected', () => {
  assert.throws(() => parseDocument(Buffer.alloc(10)), /大小无效/);
  assert.throws(() => parseDocument(Buffer.alloc(40)));
});

for (const reference of references) {
  test(`真实存档：${reference.name}`, async t => {
    const bytes = await readFile(reference.path);
    const originalHash = hash(bytes);
    const document = parseDocument(bytes);
    const snapshot = structuredClone(document.save);
    const edits = describeDuplicants(document.save);
    assert.ok(edits.length > 0);
    assert.equal(edits.length, document.save.header.gameInfo.numberOfDuplicants);

    await t.test('no-op export is byte-for-byte identical', () => {
      const unchanged = applyEdits(document.save, edits, catalog);
      assert.deepEqual(writeDocument(document, unchanged), bytes);
    });
    await t.test('invalid edits are rejected without mutating the original', () => {
      for (const change of [
        d => d.name = '',
        d => d.attributes[0].level = 1000,
        d => d.attributes[0].level = 1.5,
        d => d.attributes[0].experience = Infinity,
        d => d.totalExperience = -1,
        d => d.traits.push('UnknownTraitForTest'),
        d => d.traits.push(d.traits[0]),
        d => d.amounts.find(a => a.id === 'Stress').value = -1,
      ]) {
        const invalid = structuredClone(edits);
        change(invalid[0]);
        assert.throws(() => applyEdits(document.save, invalid, catalog));
        assert.ok(isDeepStrictEqual(document.save, snapshot));
      }
      assert.throws(() => applyEdits(document.save, [edits[0], edits[0]], catalog), /重复/);
      assert.throws(() => applyEdits(document.save, [{ ...edits[0], id: 'invalid' }], catalog), /编号无效/);
    });
    await t.test('edited duplicants reparse and all unrelated binary bytes are preserved', async () => {
      const changed = structuredClone(edits);
      changed[0].name += '测试';
      changed[0].attributes[0].level = changed[0].attributes[0].level === 20 ? 19 : 20;
      changed[0].attributes[0].experience = 123.25;
      if (!changed[0].traits.includes('DiversLung')) changed[0].traits.push('DiversLung');
      changed[0].amounts.find(a => a.id === 'Stress').value = 0;
      changed[0].amounts.find(a => a.id === 'Calories').value = 4123.456;
      changed[0].totalExperience = 10000;
      const bionic = changed.find(d => d.model !== 'Minion');
      if (bionic) bionic.name += '测试';
      const result = applyEdits(document.save, changed, catalog);
      assert.ok(isDeepStrictEqual(document.save, snapshot));
      const exported = writeDocument(document, result);
      const reopened = parseDocument(exported);
      assert.ok(isDeepStrictEqual(reopened.save, result));
      assert.deepEqual(exported.subarray(0, reopened.bodyOffset), bytes.subarray(0, document.bodyOffset));
      const beforeRanges = [];
      const afterRanges = [];
      const touchedGroups = new Set();
      for (const dupe of findDuplicants(document.save)) {
        const group = document.save.gameObjects[dupe.groupIndex];
        const editedObject = result.gameObjects[dupe.groupIndex].gameObjects[dupe.objectIndex];
        dupe.object.behaviors.forEach((b, i) => {
          if (isDeepStrictEqual(b, editedObject.behaviors[i])) return;
          const key = `${group.name}:${dupe.objectIndex}:${b.name}`;
          beforeRanges.push(document.records.get(key));
          afterRanges.push(reopened.records.get(key));
          touchedGroups.add(group.name);
        });
      }
      for (const name of touchedGroups) {
        const a = document.groups.get(name).lengthOffset;
        const b = reopened.groups.get(name).lengthOffset;
        beforeRanges.push({ start: a, end: a + 4 });
        afterRanges.push({ start: b, end: b + 4 });
      }
      assert.deepEqual(removeRanges(document.body, beforeRanges), removeRanges(reopened.body, afterRanges));
      assert.equal(hash(await readFile(reference.path)), originalHash);
    });
  });
}
if (!references.length) test('真实存档验证（设置 ONI_TEST_SAVE 指定参考文件）', { skip: true }, () => {});

test('HTTP upload, validation, download and original preservation', { skip: !references.length }, async () => {
  const app = createApp();
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.address().port}`;
  try {
    const bytes = await readFile(references[0].path);
    const loaded = await fetch(`${url}/api/upload`, { method: 'POST', headers: { 'X-Filename': encodeURIComponent('参考存档.sav') }, body: bytes });
    assert.equal(loaded.status, 200);
    const data = await loaded.json();
    assert.ok(data.duplicants.length);
    const forbidden = await fetch(`${url}/api/saves`, { headers: { Origin: 'https://example.org' } });
    assert.equal(forbidden.status, 403);
    const expired = await fetch(`${url}/api/export`, { method: 'POST', body: JSON.stringify({ sessionId: 'missing', duplicants: [] }) });
    assert.equal(expired.status, 410);
    const invalid = structuredClone(data.duplicants);
    invalid[0].name = '';
    const badExport = await fetch(`${url}/api/export`, { method: 'POST', body: JSON.stringify({ sessionId: data.sessionId, duplicants: invalid }) });
    assert.equal(badExport.status, 400);
    const unchanged = await fetch(`${url}/api/export`, { method: 'POST', body: JSON.stringify({ sessionId: data.sessionId, duplicants: data.duplicants }) });
    assert.equal(unchanged.status, 200);
    assert.deepEqual(Buffer.from(await unchanged.arrayBuffer()), bytes);
    data.duplicants[0].name = '网页导出测试';
    const changed = await fetch(`${url}/api/export`, { method: 'POST', body: JSON.stringify({ sessionId: data.sessionId, duplicants: data.duplicants }) });
    assert.equal(changed.status, 200);
    assert.match(changed.headers.get('content-disposition'), /-edited.sav/);
    const document = parseDocument(Buffer.from(await changed.arrayBuffer()));
    assert.equal(describeDuplicants(document.save)[0].name, '网页导出测试');
    const broken = await fetch(`${url}/api/upload`, { method: 'POST', body: Buffer.alloc(10) });
    assert.equal(broken.status, 400);
    assert.equal((await fetch(`${url}/api/catalog`)).status, 200);
  } finally { await new Promise(resolve => app.close(resolve)); }
});
