import { createRequire } from 'node:module';
import { deflateSync, inflateSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
const require = createRequire(import.meta.url);
// oni-save-parser uses util.isObject, removed in Node 23. Keep the
// compatibility fix local to the dependency rather than changing node:util.
const instructions = require('oni-save-parser/lib/parser/types.js');
instructions.isMetaInstruction = value => value !== null && typeof value === 'object' && Boolean(value.isMeta);
const parser = require('oni-save-parser');
export const parseSaveGame = (data) => parser.parseSaveGame(data, { versionStrictness: 'major' });
export const writeSaveGame = parser.writeSaveGame;

const { ArrayDataReader, ArrayDataWriter } = require('oni-save-parser/lib/binary-serializer');
const { parse, unparse } = require('oni-save-parser/lib/parser');
const { parseSaveGame: parseInstructions } = require('oni-save-parser/lib/save-structure/parser');
const { unparseGameObjectBehavior } = require('oni-save-parser/lib/save-structure/game-objects/game-object-behavior/parser');
const { unparseGameObject } = require('oni-save-parser/lib/save-structure/game-objects/game-object/parser');
const { unparseGameObjectGroup } = require('oni-save-parser/lib/save-structure/game-objects/game-object-group/parser');
const { unparseSettings } = require('oni-save-parser/lib/save-structure/settings/parser');
const { unparseByTemplate } = require('oni-save-parser/lib/save-structure/type-templates/template-data-parser');
const readSizes = { byte: 1, 'signed-byte': 1, 'uint-16': 2, 'int-16': 2, 'uint-32': 4, 'int-32': 4, 'uint-64': 8, 'int-64': 8, single: 4, double: 8 };
const asArrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

// Observe generator instructions without changing what the dependency reads.
// Offsets refer to the original uncompressed body, including nested storage.
export function parseDocument(input) {
  const bytes = Buffer.from(input);
  if (bytes.length < 20 || bytes.length > 128 * 1024 * 1024) throw new Error('存档大小无效（最大 128 MB）');
  const records = new Map();
  const groups = new Map();
  const objects = new Map();
  let settingsOffset;
  let groupCountOffset;
  let gameObjectsEnd;
  let bodyOffset;
  let body;
  function* observe(iterator, inBody = false) {
    let next;
    let position = 0;
    let group;
    let objectIndex;
    const behaviorStack = [];
    while (true) {
      const step = iterator.next(next);
      if (step.done) return step.value;
      let inst = step.value;
      if (inst?.dataType === 'compressed') {
        bodyOffset = position;
        body = inflateSync(bytes.subarray(position), { maxOutputLength: 512 * 1024 * 1024 });
        inst = { ...inst, parser: observe(inst.parser, true) };
      }
      if (inBody && inst?.type === 'tagged-parse:start') {
        if (inst.tag === 'GameObjectGroup') {
          group = inst.instanceName;
          if (groupCountOffset === undefined) groupCountOffset = position - 8 - Buffer.byteLength(group);
          groups.set(group, { countOffset: position, lengthOffset: position + 4 });
        }
        if (inst.tag === 'GameObjectBehavior') {
          behaviorStack.push({ name: inst.instanceName, start: position - 4 - Buffer.byteLength(inst.instanceName), group, objectIndex });
        }
      }
      if (inBody && inst?.type === 'tagged-parse:end' && inst.tag === 'GameObjectBehavior') {
        const record = behaviorStack.pop();
        if (behaviorStack.length === 0) records.set(`${record.group}:${record.objectIndex}:${record.name}`, { ...record, end: position });
      }
      if (inBody && inst?.type === 'tagged-parse:end' && inst.tag === 'GameObjectGroup') {
        groups.get(group).end = position;
        const last = objects.get(`${group}:${objectIndex}`);
        if (last) last.end = position;
        gameObjectsEnd = position;
      }
      if (inBody && inst?.type === 'progress' && inst.message.startsWith('GameObjectGroup::')) {
        const previous = objects.get(`${group}:${objectIndex}`);
        if (previous) previous.end = position;
        objectIndex = Number(inst.message.split('::').at(-1));
        objects.set(`${group}:${objectIndex}`, { start: position });
      }
      next = yield inst;
      if (inst?.type === 'read') {
        if (inst.dataType === 'reader-position') position = next;
        else if (inst.dataType === 'klei-string') {
          if (inBody && next === 'Game+Settings' && settingsOffset === undefined) settingsOffset = position;
          position += 4 + (next === null ? 0 : Buffer.byteLength(next));
        }
        else if (inst.dataType === 'byte-array') position += next.byteLength;
        else if (inst.dataType === 'skip-bytes' || inst.dataType === 'chars') position += inst.length;
        else if (readSizes[inst.dataType]) position += readSizes[inst.dataType];
      }
    }
  }
  const save = parse(new ArrayDataReader(asArrayBuffer(bytes)), observe(parseInstructions({ versionStrictness: 'major' })));
  if (!save.header.isCompressed || bodyOffset === undefined) throw new Error('目前支持压缩的 7.x 版本存档');
  return { bytes, save, records, groups, objects, settingsOffset, groupCountOffset, gameObjectsEnd, bodyOffset, body };
}

function serialize(iterator) {
  const writer = new ArrayDataWriter();
  unparse(writer, iterator, inst => {
    // The dependency subtracts four bytes twice for non-null collections.
    if (inst?.dataType === 'data-length:end' && inst.token.startPosition > inst.token.writePosition) {
      inst.token.startPosition -= 4;
    }
    return inst;
  });
  return Buffer.from(writer.getBytes());
}
const templateWriter = templates => ({ unparseByTemplate: (name, data) => unparseByTemplate(templates, name, data) });
const serializeBehavior = (behavior, templates) => serialize(unparseGameObjectBehavior(behavior, templateWriter(templates)));
const serializeObject = (object, templates) => serialize(unparseGameObject(object, templateWriter(templates)));

// Replace changed blocks or moved objects, append new objects/groups, and
// update counts and settings. Simulation bytes stay verbatim. Creation can
// update only the header's duplicant count; template bytes stay verbatim.
export function writeDocument(document, editedSave) {
  const replacements = [];
  for (const key of ['templates', 'world', 'simData', 'version', 'gameData']) {
    if (!isDeepStrictEqual(document.save[key], editedSave[key])) throw new Error(`不支持修改 ${key} 数据`);
  }
  let prefix=document.bytes.subarray(0,document.bodyOffset);
  if(!isDeepStrictEqual(document.save.header,editedSave.header)) {
    const header=structuredClone(editedSave.header);
    header.gameInfo.numberOfDuplicants=document.save.header.gameInfo.numberOfDuplicants;
    if(!isDeepStrictEqual(header,document.save.header))throw new Error('不支持修改其他 header 数据');
    const count=editedSave.gameObjects.flatMap(g=>g.gameObjects).filter(o=>o.behaviors.some(b=>b.name==='MinionIdentity')).length;
    if(editedSave.header.gameInfo.numberOfDuplicants!==count)throw new Error('复制人数与存档头信息不一致');
    const info=Buffer.from(JSON.stringify(editedSave.header.gameInfo),'utf8');
    const fixed=Buffer.from(document.bytes.subarray(0,16));fixed.writeUInt32LE(info.length,4);
    prefix=Buffer.concat([fixed,info,document.bytes.subarray(16+document.bytes.readUInt32LE(4),document.bodyOffset)]);
  }
  const replaceVerified = (start, end, baseline, data, label) => {
    if (!Number.isInteger(start) || !baseline.equals(document.body.subarray(start, end))) throw new Error(`${label} 的序列化格式未通过字节校验，已停止导出`);
    replacements.push({ start, end, data });
  };
  const replaceInt = (start, value) => {
    if (!Number.isInteger(start)) throw new Error('无法定位对象计数字段');
    const data = Buffer.alloc(4); data.writeInt32LE(value);
    replacements.push({ start, end: start + 4, data });
  };
  if (!isDeepStrictEqual(document.save.settings, editedSave.settings)) {
    const baseline = serialize(unparseSettings(document.save.settings, templateWriter(document.save.templates)));
    replaceVerified(document.settingsOffset, document.settingsOffset + baseline.length, baseline, serialize(unparseSettings(editedSave.settings, templateWriter(document.save.templates))), '游戏设置');
  }
  if (editedSave.gameObjects.length < document.save.gameObjects.length) throw new Error('不支持删除对象分组');
  for (let gi = 0; gi < document.save.gameObjects.length; gi++) {
    const group = document.save.gameObjects[gi];
    const editedGroup = editedSave.gameObjects[gi];
    if (editedGroup.name !== group.name || editedGroup.gameObjects.length < group.gameObjects.length) throw new Error('不支持重排或删除原有对象');
    let delta = 0;
    for (let oi = 0; oi < group.gameObjects.length; oi++) {
      const object = group.gameObjects[oi];
      const editedObject = editedGroup.gameObjects[oi];
      if (!isDeepStrictEqual(object.position, editedObject.position) || !isDeepStrictEqual(object.rotation, editedObject.rotation) || !isDeepStrictEqual(object.scale, editedObject.scale) || object.folder !== editedObject.folder || !isDeepStrictEqual(object.behaviors.map(b => b.name), editedObject.behaviors.map(b => b.name))) {
        const record = document.objects.get(`${group.name}:${oi}`);
        const data = serializeObject(editedObject, document.save.templates);
        replaceVerified(record?.start, record?.end, serializeObject(object, document.save.templates), data, group.name);
        delta += data.length - (record.end - record.start);
        continue;
      }
      for (let bi = 0; bi < object.behaviors.length; bi++) {
        const before = object.behaviors[bi];
        const after = editedGroup.gameObjects[oi].behaviors[bi];
        if (isDeepStrictEqual(before, after)) continue;
        const record = document.records.get(`${group.name}:${oi}:${before.name}`);
        if (!record) throw new Error(`无法定位 ${before.name} 数据块`);
        const baseline = serializeBehavior(before, document.save.templates);
        if (!baseline.equals(document.body.subarray(record.start, record.end))) {
          throw new Error(`${before.name} 的序列化格式未通过字节校验，已停止导出`);
        }
        const replacement = serializeBehavior(after, document.save.templates);
        replacements.push({ start: record.start, end: record.end, data: replacement });
        delta += replacement.length - (record.end - record.start);
      }
    }
    if (editedGroup.gameObjects.length > group.gameObjects.length) {
      const start = document.groups.get(group.name).end;
      const data = Buffer.concat(editedGroup.gameObjects.slice(group.gameObjects.length).map(object => serializeObject(object, document.save.templates)));
      replacements.push({ start, end: start, data });
      delta += data.length;
      replaceInt(document.groups.get(group.name).countOffset, editedGroup.gameObjects.length);
    }
    if (delta) {
      const start = document.groups.get(group.name).lengthOffset;
      const data = Buffer.alloc(4);
      data.writeInt32LE(document.body.readInt32LE(start) + delta);
      replacements.push({ start, end: start + 4, data });
    }
  }
  if (editedSave.gameObjects.length > document.save.gameObjects.length) {
    const added = editedSave.gameObjects.slice(document.save.gameObjects.length);
    if (new Set(editedSave.gameObjects.map(g => g.name)).size !== editedSave.gameObjects.length) throw new Error('对象分组名称重复');
    const data = Buffer.concat(added.map(group => serialize(unparseGameObjectGroup(group, templateWriter(document.save.templates)))));
    const start = document.gameObjectsEnd;
    if (!Number.isInteger(start)) throw new Error('无法定位新增对象分组');
    replacements.push({ start, end: start, data });
    replaceInt(document.groupCountOffset, editedSave.gameObjects.length);
  }
  if (!replacements.length && prefix.equals(document.bytes.subarray(0,document.bodyOffset))) return Buffer.from(document.bytes);
  replacements.sort((a, b) => a.start - b.start);
  const parts = [];
  let cursor = 0;
  for (const replacement of replacements) {
    if (replacement.start < cursor) throw new Error('数据块发生重叠');
    parts.push(document.body.subarray(cursor, replacement.start), replacement.data);
    cursor = replacement.end;
  }
  parts.push(document.body.subarray(cursor));
  const output = Buffer.concat([prefix, deflateSync(Buffer.concat(parts))]);
  const reparsed = parseSaveGame(asArrayBuffer(output));
  if (!isDeepStrictEqual(reparsed, editedSave)) throw new Error('导出后的存档未通过完整数据校验');
  return output;
}
