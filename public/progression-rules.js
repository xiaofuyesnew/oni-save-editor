export function skillPoints(experience) {
  if (!Number.isFinite(experience) || experience < 0) return 0;
  return Math.floor(Math.fround(Math.fround(Math.pow(Math.fround(Math.fround(experience / 250) / 600), Math.fround(1 / Math.fround(1.44)))) * 15));
}
export function experienceForPoints(points) {
  if (points <= 0) return 0;
  let experience = Math.ceil(150000 * Math.pow(points / 15, 1.44));
  while (skillPoints(Math.fround(experience)) < points) experience++;
  return experience;
}
// Only newly selected items add prerequisites. Existing gifted/legacy items
// can lack prerequisites; an untouched selection must stay untouched.
export function normalizeSelection(desired, previous, specs, protectedIds = []) {
  if (!Array.isArray(desired) || desired.some(id => typeof id !== 'string') || new Set(desired).size !== desired.length) throw new Error('选择列表无效或重复');
  const byId = new Map(specs.map(s => [s.id, s]));
  const selected = new Set(desired);
  for (const id of desired) if (!byId.has(id) && !previous.includes(id)) throw new Error(`不支持的编号：${id}`);
  for (const id of previous) if (!byId.has(id) && !selected.has(id)) throw new Error(`未知项目需保留：${id}`);
  for (const id of protectedIds) if (!selected.has(id)) throw new Error('赠送技能需保留');
  const removed = new Set(previous.filter(id => !selected.has(id)));
  let again = true;
  while (again) {
    again = false;
    for (const id of selected) {
      if (protectedIds.includes(id)) continue;
      if ((byId.get(id)?.requires || []).some(r => removed.has(r))) {
        selected.delete(id); removed.add(id); again = true;
      }
    }
  }
  const visiting = new Set();
  function include(id) {
    const spec = byId.get(id);
    if (!spec) throw new Error(`缺少前置项目：${id}`);
    if (visiting.has(id)) throw new Error('前置关系存在循环');
    visiting.add(id);
    for (const requirement of spec.requires || []) {
      if (!selected.has(requirement)) { include(requirement); selected.add(requirement); }
    }
    visiting.delete(id);
  }
  for (const id of [...selected]) if (!previous.includes(id) && !protectedIds.includes(id)) include(id);
  return [...selected];
}
