import { isDeepStrictEqual } from 'node:util';
import { attributes, amounts } from './catalog.js';
import { availableSkills, normalizeSelection, experienceForPoints, skillPoints } from './progression.js';
import { describeRoutine, applyRoutine } from './routines.js';
import { preserveOrder } from '../public/edit-values.js';

export const behavior = (object, name) => object.behaviors.find(b => b.name === name);
export function findDuplicants(save) {
  return save.gameObjects.flatMap((group, groupIndex) => group.gameObjects.flatMap((object, objectIndex) => {
    const identity = behavior(object, 'MinionIdentity')?.templateData;
    return identity ? [{ object, groupIndex, objectIndex, identity }] : [];
  }));
}
export function describeDuplicants(save) {
  return findDuplicants(save).map(({ object, groupIndex, objectIndex, identity }) => {
    const resume = behavior(object, 'MinionResume')?.templateData;
    return {
      id: `${groupIndex}:${objectIndex}`,
      instanceId: behavior(object, 'KPrefabID')?.templateData?.InstanceID,
      name: identity.name,
      model: identity.model?.name || 'Minion',
      arrivalCycle: Math.floor((identity.arrivalTime || 0) / 600),
      attributes: (behavior(object, 'Klei.AI.AttributeLevels')?.templateData?.saveLoadLevels || []).map(a => ({ id: a.attributeId, label: attributes[a.attributeId] || a.attributeId, level: a.level, experience: a.experience })),
      traits: [...(behavior(object, 'Klei.AI.Traits')?.templateData?.TraitIds || [])],
      amounts: (behavior(object, 'MinionModifiers')?.extraData?.amounts || []).filter(a => amounts[a.name]).map(a => ({ id: a.name, value: a.value.value / (amounts[a.name].scale || 1), ...amounts[a.name] })),
      totalExperience: resume?.totalExperienceGained ?? null,
      masteredSkills: (resume?.MasteryBySkillID || []).filter(([, mastered]) => mastered).map(([id]) => id),
      grantedSkills: [...(resume?.GrantedSkillIDs || [])],
      interests: (resume?.AptitudeBySkillGroup || []).map(([key,value])=>({hash:key.hash,value})),
      ...describeRoutine(save, object),
    };
  });
}
function number(value, label, min, max, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${label}必须是 ${min} 至 ${max} 的${integer ? '整数' : '数字'}`);
  }
  return integer ? value : Math.fround(value);
}

export function applyEdits(save, edits, catalog) {
  if (!Array.isArray(edits)) throw new Error('复制人修改列表无效');
  const originals = describeDuplicants(save);
  const originalById = new Map(originals.map(d => [d.id, d]));
  const editable = new Map(findDuplicants(save).map(d => [`${d.groupIndex}:${d.objectIndex}`, d]));
  const result = { ...save, gameObjects: save.gameObjects.map(g => ({ ...g, gameObjects: [...g.gameObjects] })) };
  const seen = new Set();
  for (const submitted of edits) {
    if (!submitted || !editable.has(submitted.id) || seen.has(submitted.id)) throw new Error('复制人编号无效或重复');
    seen.add(submitted.id);
    const original = originalById.get(submitted.id);
    const edit = { ...submitted,
      masteredSkills: preserveOrder(submitted.masteredSkills, original.masteredSkills),
      interests: preserveOrder(submitted.interests, original.interests, item => item?.hash),
      forbiddenFoods: preserveOrder(submitted.forbiddenFoods, original.forbiddenFoods),
    };
    if (isDeepStrictEqual(edit, original)) continue;
    const { object, groupIndex, objectIndex } = editable.get(edit.id);
    const clone = { ...object, behaviors: object.behaviors.map(b => ['MinionIdentity', 'Klei.AI.AttributeLevels', 'Klei.AI.Traits', 'MinionModifiers', 'MinionResume', 'ChoreConsumer', 'ConsumableConsumer'].includes(b.name) ? structuredClone(b) : b) };
    if (edit.name !== original.name) {
      if (typeof edit.name !== 'string' || !edit.name.trim() || edit.name.length > 40 || /[\x00-\x1f<>]/.test(edit.name)) throw new Error('姓名应为 1 至 40 个字符，不能包含控制字符或尖括号');
      behavior(clone, 'MinionIdentity').templateData.name = edit.name.trim();
    }
    if (!Array.isArray(edit.attributes) || edit.attributes.length !== original.attributes.length) throw new Error('属性列表无效');
    const levels = behavior(clone, 'Klei.AI.AttributeLevels')?.templateData?.saveLoadLevels || [];
    for (let i = 0; i < levels.length; i++) {
      const attr = edit.attributes[i];
      if (attr?.id !== levels[i].attributeId) throw new Error('属性编号或顺序无效');
      if (attr.level !== original.attributes[i].level) levels[i].level = number(attr.level, attr.label || attr.id, -100, 100, true);
      if (attr.experience !== original.attributes[i].experience) levels[i].experience = number(attr.experience, '属性经验', 0, 1e9);
    }
    if (!Array.isArray(edit.traits) || edit.traits.length > 64 || new Set(edit.traits).size !== edit.traits.length) throw new Error('特质列表无效或包含重复特质');
    const allowedTraits = new Set([...catalog.traits.map(t => t.id), ...original.traits]);
    if (edit.traits.some(id => !allowedTraits.has(id))) throw new Error('不支持的特质编号');
    const traits = behavior(clone, 'Klei.AI.Traits');
    if (traits) traits.templateData.TraitIds = [...edit.traits];
    else if (edit.traits.length) throw new Error('此复制人没有可编辑的特质数据');
    if (!Array.isArray(edit.amounts) || edit.amounts.length !== original.amounts.length) throw new Error('状态列表无效');
    const status = behavior(clone, 'MinionModifiers')?.extraData?.amounts || [];
    for (let i = 0; i < edit.amounts.length; i++) {
      const amount = edit.amounts[i];
      const before = original.amounts[i];
      if (amount?.id !== before.id) throw new Error('状态编号或顺序无效');
      if (amount.value === before.value) continue;
      const spec = amounts[amount.id];
      const value = number(amount.value, spec.label, spec.min, spec.max);
      status.find(a => a.name === amount.id).value.value = Math.fround(value * (spec.scale || 1));
    }
    if (edit.totalExperience !== original.totalExperience) {
      const resume = behavior(clone, 'MinionResume');
      if (!resume || original.totalExperience === null) throw new Error('此复制人没有技能经验数据');
      resume.templateData.totalExperienceGained = number(edit.totalExperience, '技能总经验', 0, 1e9);
    }
    const resume = behavior(clone, 'MinionResume')?.templateData;
    if (edit.masteredSkills !== undefined && !isDeepStrictEqual(edit.masteredSkills, original.masteredSkills)) {
      if(!resume)throw new Error('此复制人缺少技能数据');
      const protectedSkills=original.grantedSkills.filter(id=>original.masteredSkills.includes(id));
      const learned=normalizeSelection(edit.masteredSkills,original.masteredSkills,availableSkills(save,original.model,catalog),protectedSkills);
      resume.MasteryBySkillID = (resume.MasteryBySkillID || []).filter(([id])=>!original.masteredSkills.includes(id) || learned.includes(id)).map(([id,value])=>[id,learned.includes(id)?true:value]);
      for(const id of learned)if(!resume.MasteryBySkillID.some(([key])=>key===id))resume.MasteryBySkillID.push([id,true]);
      const needed=learned.length-original.grantedSkills.length;
      if(skillPoints(resume.totalExperienceGained)<needed)resume.totalExperienceGained=Math.fround(experienceForPoints(needed));
      resume.currentHat=null;resume.targetHat=null;
    }
    if (edit.interests !== undefined && !isDeepStrictEqual(edit.interests,original.interests)) {
      if(!resume || original.model!=='Minion')throw new Error('此复制人暂不支持修改兴趣');
      const allowed=new Set((catalog.interests||[]).filter(i=>!i.dlc||save.header.gameInfo.dlcIds?.includes(i.dlc)).map(i=>i.hash));
      if(!Array.isArray(edit.interests)||edit.interests.length>32||new Set(edit.interests.map(i=>i?.hash)).size!==edit.interests.length)throw new Error('兴趣列表无效或重复');
      for(const i of edit.interests) {
        const old=original.interests.find(o=>o.hash===i.hash);
        if(!allowed.has(i.hash) && (!old||!isDeepStrictEqual(i,old)))throw new Error('未知兴趣需保留原值');
        if(allowed.has(i.hash))number(i.value,'兴趣强度',0,10);
      }
      if(original.interests.some(i=>!allowed.has(i.hash)&&!edit.interests.some(e=>isDeepStrictEqual(i,e))))throw new Error('未知兴趣需保留');
      resume.AptitudeBySkillGroup=edit.interests.map(i=>[{hash:i.hash},Math.fround(i.value)]);
    }
    applyRoutine(save, clone, edit, original);
    result.gameObjects[groupIndex].gameObjects[objectIndex] = clone;
  }
  return result;
}
