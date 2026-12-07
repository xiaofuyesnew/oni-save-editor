import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { inflateSync } from 'node:zlib';
import { parseSaveGame, writeSaveGame } from '../src/parser.js';

const filename = process.argv[2];
if (!filename) throw new Error('用法：npm run inspect -- <存档路径>');
const bytes = readFileSync(filename);
const save = parseSaveGame(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { versionStrictness: 'major' });
const interesting = new Set(['KPrefabID', 'MinionIdentity', 'Klei.AI.AttributeLevels', 'Klei.AI.Traits', 'MinionModifiers', 'MinionResume', 'Traits', 'AttributeLevels']);
console.log(JSON.stringify({ header: save.header, world: { width: save.world.WidthInCells, height: save.world.HeightInCells }, groups: save.gameObjects.filter(g => /Minion|Bionic/.test(g.name)).map(g => ({ name: g.name, count: g.gameObjects.length })), duplicants: save.gameObjects.flatMap(g => g.gameObjects).filter(o => o.behaviors.some(b => b.name === 'MinionIdentity')).map(o => ({ behaviors: o.behaviors.filter(b => interesting.has(b.name)), behaviorNames: o.behaviors.map(b => b.name) })) }, (key, value) => value instanceof ArrayBuffer || ArrayBuffer.isView(value) ? `[${value.byteLength} bytes]` : value, 2));
if (process.argv.includes('--roundtrip')) {
  const written = writeSaveGame(save);
  const reparsed = parseSaveGame(written, { versionStrictness: 'major' });
  console.log('Roundtrip:', written.byteLength, reparsed.version);
  console.log('Parsed data identical:', isDeepStrictEqual(save, reparsed));
  const inflated = data => {
    const buffer = Buffer.from(data);
    for (let i = 16; i < buffer.length - 2; i++) {
      if (buffer[i] === 0x78 && [0x01, 0x9c, 0xda].includes(buffer[i + 1])) {
        try { return { offset: i, body: inflateSync(buffer.subarray(i)) }; } catch {}
      }
    }
    throw new Error('No zlib stream found');
  };
  const original = inflated(bytes);
  const exported = inflated(written);
  console.log('Body offsets:', original.offset, exported.offset, 'Uncompressed bytes identical:', original.body.equals(exported.body));
  if (!original.body.equals(exported.body)) {
    let first = 0;
    while (original.body[first] === exported.body[first] && first < original.body.length) first++;
    console.log('First difference:', first, original.body.subarray(first, first + 48).toString('hex'), exported.body.subarray(first, first + 48).toString('hex'));
  }
}
