import { isDeepStrictEqual } from 'node:util';
import { behavior } from './duplicants.js';
import { geyserTypes } from './geyser-types.js';

const F = Math.fround;
const A = F(0.002472623);
const fields = ['name', 'worldId', 'x', 'y', 'rate', 'eruptionPeriod', 'eruptionDuration', 'activeCycles', 'dormantCycles', 'studied', 'uncovered'];
const requiredBehaviors = ['KPrefabID', 'StateMachineController', 'PrimaryElement', 'InfraredPrimaryElement', 'KBoxCollider2D', 'Klei.AI.Modifiers', 'Prioritizable', 'Uncoverable', 'CodexEntryRedirector', 'Geyser', 'GeyserConfigurator', 'Studyable', 'ElementEmitter', 'UserNameable'];
const optionalBehaviors = new Set(['InfraredPrimaryElement']);
const leftOffset = width => Math.floor(width / 2) - width + 1;

// GeyserInstanceConfiguration.Init recomputes cached values on load. Match
// the game's float32 logistic Resample and update rolls as well as caches.
export function resample(roll, [min, max]) {
  const q = F(F(roll * F(1 - F(A * 2))) + A);
  const ratio = F(F(-F(Math.log(F(F(1 / q) - 1))) + 6) / 12);
  return F(F(ratio * F(max - min)) + min);
}
function rollFor(value, range, label) {
  const [min, max] = range;
  const tolerance = 0.00001 * Math.max(1, Math.abs(min), Math.abs(max));
  if (!Number.isFinite(value) || value < min - tolerance || value > max + tolerance) throw new Error(`${label}应在 ${min} 至 ${max} 之间`);
  if (min === max) return F(0.5);
  const ratio = (Math.max(min, Math.min(max, value)) - min) / (max - min);
  return F(Math.max(0, Math.min(1, (1 / (1 + Math.exp(6 - 12 * ratio)) - A) / (1 - 2 * A))));
}
export function defaultGeyserValues(type) {
  const config = Object.fromEntries(['rate', 'iterationLength', 'iterationPercent', 'yearLength', 'yearPercent'].map(key => [key, resample(0.5, type[key])]));
  return { rate: config.rate, eruptionPeriod: config.iterationLength, eruptionDuration: config.iterationLength * config.iterationPercent, activeCycles: config.yearLength * config.yearPercent / 600, dormantCycles: config.yearLength * (1 - config.yearPercent) / 600 };
}

export function describeWorlds(save, strings = new Map()) {
  const worlds = save.gameObjects.flatMap(g => g.gameObjects).flatMap(o => {
    const w = behavior(o, 'WorldContainer')?.templateData;
    if (!w || w.isModuleInterior) return [];
    return [{ id: w.id, label: w.overrideName || strings.get(w.worldType) || w.worldName?.split('/').at(-1) || `星球 ${w.id}`, offsetX: w.worldOffset.x, offsetY: w.worldOffset.y, width: w.worldSize.x, height: w.worldSize.y, discovered: w.isDiscovered }];
  });
  return worlds.length ? worlds : [{ id: 0, label: '主星球', offsetX: 0, offsetY: 0, width: save.world.WidthInCells, height: save.world.HeightInCells, discovered: true }];
}
function worldAt(worlds, position) {
  return worlds.find(w => position.x >= w.offsetX && position.x < w.offsetX + w.width && position.y >= w.offsetY && position.y < w.offsetY + w.height);
}
export function findGeysers(save) {
  return save.gameObjects.flatMap((g, gi) => g.gameObjects.flatMap((object, oi) => {
    const config = behavior(object, 'Geyser')?.templateData?.configuration;
    return config && g.name.startsWith('GeyserGeneric_') ? [{ id: `geyser:${gi}:${oi}`, object, gi, oi, typeId: g.name.slice('GeyserGeneric_'.length), config }] : [];
  }));
}
export function describeGeysers(save, types = geyserTypes(), worlds = describeWorlds(save)) {
  return findGeysers(save).map(g => {
    const type = types.find(t => t.id === g.typeId);
    const c = g.config;
    const world = worldAt(worlds, g.object.position);
    const values = type ? {
      rate: resample(c.rateRoll, type.rate), eruptionPeriod: resample(c.iterationLengthRoll, type.iterationLength),
      eruptionDuration: resample(c.iterationLengthRoll, type.iterationLength) * resample(c.iterationPercentRoll, type.iterationPercent),
      activeCycles: resample(c.yearLengthRoll, type.yearLength) * resample(c.yearPercentRoll, type.yearPercent) / 600,
      dormantCycles: resample(c.yearLengthRoll, type.yearLength) * (1 - resample(c.yearPercentRoll, type.yearPercent)) / 600,
    } : { rate: c.scaledRate, eruptionPeriod: c.scaledIterationLength, eruptionDuration: c.scaledIterationLength * c.scaledIterationPercent, activeCycles: c.scaledYearLength * c.scaledYearPercent / 600, dormantCycles: c.scaledYearLength * (1 - c.scaledYearPercent) / 600 };
    return { id: g.id, typeId: g.typeId, label: type?.label || g.typeId, instanceId: behavior(g.object, 'KPrefabID')?.templateData.InstanceID, name: behavior(g.object, 'UserNameable')?.templateData.savedName || type?.label || g.typeId, worldId: world?.id ?? null, x: Math.floor(g.object.position.x) - (world?.offsetX || 0), y: Math.floor(g.object.position.y) - (world?.offsetY || 0), ...values, studied: Boolean(behavior(g.object, 'Studyable')?.templateData.studied), uncovered: Boolean(behavior(g.object, 'Uncoverable')?.templateData.hasBeenUncovered) };
  });
}
export function geyserCapabilities(save, types = geyserTypes()) {
  const templateNames = new Set(save.templates.map(t => t.name));
  const missing = requiredBehaviors.filter(name => !optionalBehaviors.has(name) && !templateNames.has(name));
  const existing = new Set(findGeysers(save).map(g => g.typeId));
  const dlcs = new Set(save.header.gameInfo.dlcIds || []);
  return {
    reason: missing.length ? '此存档缺少间歇泉组件模板，暂时无法新增。' : '',
    types: types.filter(t => !t.requiredDlc || dlcs.has(t.requiredDlc) || existing.has(t.id)).map(t => ({ ...t, existing: existing.has(t.id), defaults: defaultGeyserValues(t) })),
  };
}
function hashString(value) {
  let hash = 0;
  for (const c of value.toLowerCase()) hash = (c.charCodeAt(0) + (hash << 6) + (hash << 16) - hash) | 0;
  return { hash };
}
function nameValue(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f<>]/.test(name)) throw new Error('泉／火山名称应为 1 至 80 个字符，不能包含控制字符或尖括号');
  return name.trim();
}
function newObject(save, type, instanceId) {
  // Construct fresh component data from this save's templates; no foreign
  // state, mods, references, or another object's running state are copied.
  const data = {
    KPrefabID: { InstanceID: instanceId, serializedTags: [] }, StateMachineController: {},
    PrimaryElement: { ElementID: 1071649902, _Temperature: F(type.bodyTemperature), diseaseID: { hash: 0 }, diseaseCount: 0, Units: F(1) },
    Prioritizable: { masterPriority: -2147483648, masterPrioritySetting: { priority_class: 0, priority_value: 5 } },
    Uncoverable: { hasBeenUncovered: true }, Geyser: { configuration: {}, serializedTimeShift: F(0) },
    Studyable: { studied: false, markedForStudy: false, workTimeRemaining: F(3600), numberOfUses: 0 }, UserNameable: { savedName: type.label },
  };
  const behaviors = requiredBehaviors.filter(name => !optionalBehaviors.has(name) || save.templates.some(t => t.name === name)).map(name => {
    const template = save.templates.find(t => t.name === name);
    const templateData = data[name] || {};
    if ([...template.fields, ...template.properties].some(f => !Object.hasOwn(templateData, f.name))) throw new Error(`${name} 的组件模板与已支持版本不同，无法新增`);
    let extraRaw;
    if (name === 'StateMachineController') {
    // Serializer v12+: version, payload length, entry count. Zero entries
      // let the game initialize the new object's state machines normally.
      const raw = findGeysers(save).map(g => behavior(g.object, 'StateMachineController')?.extraRaw).find(raw => raw?.byteLength >= 12);
      const version = raw ? Buffer.from(raw).readInt32LE(0) : 20;
      const bytes = Buffer.alloc(12); bytes.writeInt32LE(version >= 12 ? version : 20, 0); bytes.writeInt32LE(4, 4);
      extraRaw = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    return { name, templateData, extraData: name === 'Klei.AI.Modifiers' ? { amounts: [], diseases: [] } : undefined, extraRaw };
  });
  return { position: { x: 0, y: 0, z: F(-18.5) }, rotation: { x: F(0), y: F(0), z: F(0), w: F(1) }, scale: { x: F(1), y: F(1), z: F(1) }, folder: 0, behaviors };
}
function applyValues(object, edit, before, type, worlds, isNew) {
  const changed = key => isNew || edit[key] !== before[key];
  if (changed('name')) behavior(object, 'UserNameable').templateData.savedName = nameValue(edit.name);
  for (const [key, component, field] of [['studied', 'Studyable', 'studied'], ['uncovered', 'Uncoverable', 'hasBeenUncovered']]) {
    if (changed(key)) {
      if (typeof edit[key] !== 'boolean') throw new Error(`${key === 'studied' ? '分析' : '揭露'}状态无效`);
      const b = behavior(object, component); if (!b) throw new Error(`对象缺少 ${component} 组件`);
      b.templateData[field] = edit[key];
      if (key === 'studied') { b.templateData.markedForStudy = false; if (edit[key]) b.templateData.workTimeRemaining = F(0); }
    }
  }
  if (changed('worldId') || changed('x') || changed('y')) {
    const w = worlds.find(w => w.id === edit.worldId);
    if (!w || !Number.isInteger(edit.x) || !Number.isInteger(edit.y)) throw new Error('请选择有效星球并输入整数坐标');
    const width = type?.width || 4, height = type?.height || 4;
    if (edit.x + leftOffset(width) < 0 || edit.y < 0 || edit.x + Math.floor(width / 2) >= w.width || edit.y + height > w.height) throw new Error('泉／火山占用区域超出所选星球边界');
    object.position.x = F(w.offsetX + edit.x + 0.5);
    object.position.y = F(w.offsetY + edit.y + 0.01);
  }
  const configChanged = ['rate', 'eruptionPeriod', 'eruptionDuration', 'activeCycles', 'dormantCycles'].some(changed);
  if (!configChanged) return;
  if (!type) throw new Error('未知或模组泉类型暂不支持修改喷发参数');
  for (const key of ['rate', 'eruptionPeriod', 'eruptionDuration', 'activeCycles', 'dormantCycles']) if (typeof edit[key] !== 'number' || !Number.isFinite(edit[key]) || edit[key] <= 0) throw new Error('喷发参数必须是大于 0 的有限数字');
  const c = behavior(object, 'Geyser').templateData.configuration;
  if (isNew) c.typeId = hashString(type.id);
  const set = (rollKey, cachedKey, value, range, label) => { c[rollKey] = rollFor(value, range, label); c[cachedKey] = resample(c[rollKey], range); };
  if (changed('rate')) set('rateRoll', 'scaledRate', edit.rate, type.rate, '活跃期每周期产量（kg）');
  if (changed('eruptionPeriod')) set('iterationLengthRoll', 'scaledIterationLength', edit.eruptionPeriod, type.iterationLength, '喷发间隔（秒）');
  if (changed('eruptionDuration') || changed('eruptionPeriod')) set('iterationPercentRoll', 'scaledIterationPercent', edit.eruptionDuration / edit.eruptionPeriod, type.iterationPercent, '喷发时间占比');
  if (changed('activeCycles') || changed('dormantCycles')) {
    const length = (edit.activeCycles + edit.dormantCycles) * 600;
    set('yearLengthRoll', 'scaledYearLength', length, type.yearLength, '活跃与休眠的总时长（秒）');
    set('yearPercentRoll', 'scaledYearPercent', edit.activeCycles / (edit.activeCycles + edit.dormantCycles), type.yearPercent, '活跃时间占比');
  }
}
function assertNoOverlap(object, type, others, types) {
  const width = type?.width || 4;
  const x = Math.floor(object.position.x) + leftOffset(width), y = Math.floor(object.position.y);
  for (const other of others) {
    const t = types.find(t => t.id === other.typeId);
    const otherWidth = t?.width || 4;
    const ox = Math.floor(other.object.position.x) + leftOffset(otherWidth), oy = Math.floor(other.object.position.y);
    if (x < ox + otherWidth && x + width > ox && y < oy + (t?.height || 4) && y + (type?.height || 4) > oy) throw new Error('所选位置与另一处泉／火山重叠，请调整坐标');
  }
}
export function applyGeyserEdits(save, changes = {}, types = geyserTypes()) {
  if (!changes || typeof changes !== 'object') throw new Error('间歇泉修改列表无效');
  const { edits = [], additions = [] } = changes;
  if (!Array.isArray(edits) || !Array.isArray(additions) || additions.length > 100) throw new Error('泉／火山新增列表无效（每次最多 100 个）');
  const worlds = describeWorlds(save);
  const original = new Map(describeGeysers(save, types, worlds).map(g => [g.id, g]));
  const objects = new Map(findGeysers(save).map(g => [g.id, g]));
  const result = { ...save, settings: { ...save.settings }, gameObjects: save.gameObjects.map(g => ({ ...g, gameObjects: [...g.gameObjects] })) };
  const seen = new Set();
  const moved = [];
  for (const edit of edits) {
    if (!edit || !objects.has(edit.id) || seen.has(edit.id)) throw new Error('泉／火山编号无效或重复');
    seen.add(edit.id);
    const g = objects.get(edit.id), before = original.get(edit.id);
    if (edit.typeId !== undefined && edit.typeId !== g.typeId) throw new Error('已有泉／火山的类型不能直接更换');
    if (fields.every(key => isDeepStrictEqual(edit[key], before[key]))) continue;
    const object = structuredClone(g.object), type = types.find(t => t.id === g.typeId);
    applyValues(object, edit, before, type, worlds, false);
    result.gameObjects[g.gi].gameObjects[g.oi] = object;
    if (['worldId', 'x', 'y'].some(key => edit[key] !== before[key])) moved.push({ id: g.id, object, type });
  }
  if (additions.length) {
    const caps = geyserCapabilities(save, types);
    if (caps.reason) throw new Error(caps.reason);
    const permitted = new Map(caps.types.map(t => [t.id, t]));
    let maxId = 0;
    const scan = value => {
      if (!value || typeof value !== 'object' || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return;
      if (Number.isInteger(value.InstanceID)) maxId = Math.max(maxId, value.InstanceID);
      Object.values(value).forEach(scan);
    };
    scan(save.gameObjects);
    if (!Number.isInteger(save.settings.nextUniqueID) || save.settings.nextUniqueID < 0) throw new Error('存档的唯一编号计数器无效');
    let nextId = Math.max(save.settings.nextUniqueID, maxId + 1);
    for (const edit of additions) {
      const type = permitted.get(edit?.typeId);
      if (!type) throw new Error('此存档或 DLC 不支持所选泉／火山类型');
      if (nextId >= 2147483647) throw new Error('对象编号已达到上限');
      const object = newObject(save, type, nextId++);
      applyValues(object, edit, null, type, worlds, true);
      assertNoOverlap(object, type, findGeysers(result), types);
      const name = `GeyserGeneric_${type.id}`;
      let group = result.gameObjects.find(g => g.name === name);
      if (!group) { group = { name, gameObjects: [] }; result.gameObjects.push(group); }
      group.gameObjects.push(object);
    }
    result.settings.nextUniqueID = nextId;
  }
  const finalObjects = findGeysers(result);
  for (const item of moved) assertNoOverlap(item.object, item.type, finalObjects.filter(g => g.id !== item.id), types);
  return result;
}
