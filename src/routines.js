import { isDeepStrictEqual } from 'node:util';
import { hashString, globalBehavior } from './progression.js';
import { choreTypes, foodTypes, scheduleGroups } from './routine-data.js';
const behavior=(object,name)=>object.behaviors.find(b=>b.name===name);

function foodField(save, data) {
 const info=save.header.gameInfo;
 const legacy=info.saveMajorVersion<7 || (info.saveMajorVersion===7 && info.saveMinorVersion<29);
 const field=legacy?'forbiddenTags':'forbiddenTagSet';
 return Array.isArray(data?.[field])?field:null;
}
export function describeRoutine(save, object) {
 const priorities=behavior(object,'ChoreConsumer')?.templateData?.choreGroupPriorities;
 const food=behavior(object,'ConsumableConsumer')?.templateData;
 const field=foodField(save,food);
 return {
  priorities:Array.isArray(priorities)?priorities.map(([key,value])=>({hash:key.hash,priority:value.priority})):null,
  forbiddenFoods:field?food[field].map(t=>t.name):null,
 };
}
export function applyRoutine(save, object, edit, original) {
 if(edit.priorities!==undefined && !isDeepStrictEqual(edit.priorities,original.priorities)) {
  const data=behavior(object,'ChoreConsumer')?.templateData;
  if(!data || !Array.isArray(original.priorities))throw new Error('此复制人缺少工作优先级数据');
  const allowed=new Set(choreTypes().map(t=>t.hash));
  if(!Array.isArray(edit.priorities)||edit.priorities.length!==original.priorities.length)throw new Error('工作优先级列表无效');
  edit.priorities.forEach((item,i)=>{
   const before=original.priorities[i];
   if(item?.hash!==before.hash)throw new Error('工作类别编号或顺序无效');
   if(item.priority===before.priority)return;
   if(!allowed.has(item.hash))throw new Error('未知工作类别需保留原值');
   if(!Number.isInteger(item.priority)||item.priority<0||item.priority>5)throw new Error('工作优先级应为 0 至 5 的整数');
   data.choreGroupPriorities[i][1].priority=item.priority;
  });
 }
 if(edit.forbiddenFoods!==undefined && !isDeepStrictEqual(edit.forbiddenFoods,original.forbiddenFoods)) {
  const data=behavior(object,'ConsumableConsumer')?.templateData;
  const field=foodField(save,data);
  if(!field || !Array.isArray(original.forbiddenFoods))throw new Error('此复制人缺少食物限制数据');
  if((behavior(object,'MinionIdentity')?.templateData?.model?.name||'Minion')!=='Minion')throw new Error('暂仅支持普通复制人的食物限制');
  const allowed=new Set(foodTypes(save).map(t=>t.id));
  if(!Array.isArray(edit.forbiddenFoods)||edit.forbiddenFoods.length>1024||new Set(edit.forbiddenFoods).size!==edit.forbiddenFoods.length||edit.forbiddenFoods.some(id=>typeof id!=='string'))throw new Error('食物限制列表无效或重复');
  if(edit.forbiddenFoods.some(id=>!allowed.has(id)&&!original.forbiddenFoods.includes(id)) || original.forbiddenFoods.some(id=>!allowed.has(id)&&!edit.forbiddenFoods.includes(id)))throw new Error('未知食物或其他消耗品限制需保留');
  const kept=data[field].filter(t=>edit.forbiddenFoods.includes(t.name));
  for(const id of edit.forbiddenFoods)if(!kept.some(t=>t.name===id))kept.push({name:id,hash:hashString(id)});
  data[field]=kept;
 }
}

export function describeSchedules(save) {
 const schedules=globalBehavior(save,'ScheduleManager')?.templateData?.schedules;
 if(!Array.isArray(schedules))return {schedules:[],assignments:[]};
 const listed=schedules.map((s,i)=>({id:String(i),name:s.name,alarmActivated:s.alarmActivated,blocks:s.blocks.map(b=>b.GroupId),editable:s.blocks.length>0&&s.blocks.length%24===0}));
 const assignments=[];
 for(let gi=0;gi<save.gameObjects.length;gi++)for(let oi=0;oi<save.gameObjects[gi].gameObjects.length;oi++) {
  const o=save.gameObjects[gi].gameObjects[oi];if(!behavior(o,'MinionIdentity'))continue;
  const instanceId=behavior(o,'KPrefabID')?.templateData?.InstanceID;
  const found=schedules.map((s,i)=>s.assigned.some(a=>a.id===instanceId)?String(i):null).filter(id=>id!==null);
  assignments.push({duplicantId:`${gi}:${oi}`,scheduleId:found.length===1?found[0]:null});
 }
 return {schedules:listed,assignments};
}
export function applyScheduleEdits(save, edit) {
 if(edit===undefined)return save;
 if(!edit || typeof edit!=='object'||Array.isArray(edit))throw new Error('作息修改数据无效');
 const original=describeSchedules(save);
 if(isDeepStrictEqual(original,edit))return save;
 const result={...save,gameObjects:save.gameObjects.map(g=>({...g,gameObjects:g.gameObjects.map(o=>g.name==='SaveGame'?{...o,behaviors:o.behaviors.map(b=>b.name==='ScheduleManager'?structuredClone(b):b)}:o)}))};
 const raw=globalBehavior(result,'ScheduleManager')?.templateData?.schedules;
 if(!raw)throw new Error('存档缺少作息表');
 if(edit.schedules!==undefined) {
  if(!Array.isArray(edit.schedules)||edit.schedules.length!==original.schedules.length)throw new Error('作息表列表无效');
  for(let i=0;i<edit.schedules.length;i++) {
   const s=edit.schedules[i],before=original.schedules[i];
   if(s?.id!==before.id)throw new Error('作息表编号或顺序无效');
   if(isDeepStrictEqual(s,before))continue;
   if(!before.editable)throw new Error('此作息表长度暂不支持编辑');
   if(typeof s.name!=='string'||!s.name.trim()||s.name.length>60||/[\x00-\x1f<>]/.test(s.name))throw new Error('作息表名称应为 1 至 60 个字符');
   if(typeof s.alarmActivated!=='boolean')throw new Error('作息提示音开关无效');
   if(!Array.isArray(s.blocks)||s.blocks.length!==before.blocks.length)throw new Error('作息时间段数量必须保持原样');
   const blockNames=new Map(raw.flatMap(t=>t.blocks).map(b=>[b.GroupId,b.name]));
   s.blocks.forEach((id,h)=>{
    if(id===before.blocks[h])return;
    const group=scheduleGroups.find(g=>g.id===id);if(!group)throw new Error('未知作息类别不能新增');
    raw[i].blocks[h].GroupId=id;
    // Use this save's localized block name wherever possible.
    raw[i].blocks[h].name=blockNames.get(id)||group.label;
   });
   if(s.name!==before.name)raw[i].name=s.name.trim();
   raw[i].alarmActivated=s.alarmActivated;
  }
 }
 if(edit.assignments!==undefined) {
  if(!Array.isArray(edit.assignments)||edit.assignments.length!==original.assignments.length)throw new Error('作息成员列表无效');
  edit.assignments.forEach((a,i)=>{
   const before=original.assignments[i];
   if(a?.duplicantId!==before.duplicantId)throw new Error('作息成员编号或顺序无效');
   if(a.scheduleId===before.scheduleId)return;
   const target=original.schedules.find(s=>s.id===a.scheduleId);
   if(!target?.editable)throw new Error('请选择有效的作息表');
   const [gi,oi]=a.duplicantId.split(':').map(Number);
   const instanceId=behavior(save.gameObjects[gi].gameObjects[oi],'KPrefabID')?.templateData?.InstanceID;
   if(!Number.isInteger(instanceId))throw new Error('复制人对象编号无效');
   let assigned={id:instanceId};
   for(const s of raw){assigned=s.assigned.find(r=>r.id===instanceId)||assigned;s.assigned=s.assigned.filter(r=>r.id!==instanceId);}
   raw[Number(target.id)].assigned.push(assigned);
  });
 }
 return result;
}
