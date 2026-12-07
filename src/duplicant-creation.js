import { behavior, findDuplicants, describeDuplicants, applyEdits } from './duplicants.js';
import { globalBehavior } from './progression.js';

// Audited stock components whose nonempty data contains no entity references,
// apart from the identity/proxy link that is explicitly reassigned below.
const safeFields = {
 KPrefabID:['InstanceID','serializedTags'], MinionIdentity:['model','name','gender','stickerType','arrivalTime','voiceIdx','assignableProxy','genderStringKey','nameStringKey','personalityResourceId'],
 'Klei.AI.Traits':['TraitIds'], 'Klei.AI.Effects':['saveLoadEffects','saveLoadImmunities'], 'Klei.AI.AttributeLevels':['saveLoadLevels'],
 ChoreConsumer:['choreGroupPriorities'],Storage:['onlyFetchMarkedItems','shouldSaveItems','workTimeRemaining','numberOfUses'],Health:['canBeIncapacitated'],OxygenBreather:['accumulatedCO2'],
 PrimaryElement:['ElementID','_Temperature','diseaseID','diseaseCount','Units'],Accessorizer:['accessories','clothingItems'],WearableAccessorizer:['clothingItems','joyResponsePermitId','customOutfitItems','wearables'],
 FactionAlignment:['alignmentActive','targeted','targetable'],RangedAttackable:['workTimeRemaining','numberOfUses'],Pickupable:['deleteOffGrid','workTimeRemaining','numberOfUses'],
 ClothingWearer:['currentClothing'],ConsumableConsumer:['forbiddenTags','forbiddenTagSet'],MinionResume:['MasteryByRoleID','MasteryBySkillID','GrantedSkillIDs','AptitudeByRoleGroup','AptitudeBySkillGroup','currentRole','targetRole','currentHat','targetHat','totalExperienceGained'],
 Facing:['facingLeft'],Clearable:['isMarkedForClear','workTimeRemaining','numberOfUses'],Prioritizable:['masterPriority','masterPrioritySetting'],
};
function assertTemplate(object) {
 if(behavior(object,'MinionIdentity')?.templateData?.model?.name!=='Minion')throw new Error('新增功能仅支持普通复制人模板');
 for(const b of object.behaviors) {
  if(Object.keys(b.templateData||{}).some(key=>!safeFields[b.name]?.includes(key)))throw new Error(`模板含未支持的数据：${b.name}`);
  if(b.extraRaw?.byteLength && !['StateMachineController','Navigator'].includes(b.name))throw new Error(`模板含未支持的原始数据：${b.name}`);
  if(b.extraData!==undefined && !['MinionModifiers','Storage'].includes(b.name))throw new Error(`模板含未支持的扩展数据：${b.name}`);
 }
 for(const name of ['KPrefabID','MinionIdentity','MinionModifiers','MinionResume','StateMachineController','Navigator'])if(!behavior(object,name))throw new Error(`模板缺少 ${name}`);
 const state=Buffer.from(behavior(object,'StateMachineController').extraRaw||[]);
 if(state.length<12||state.readInt32LE(0)<12)throw new Error('模板状态机版本不支持新增');
 const nav=Buffer.from(behavior(object,'Navigator').extraRaw||[]);
 if(nav.length<5||nav.length!==5+nav.readInt32LE(1)*5)throw new Error('模板导航数据格式不支持新增');
}
export function creationCapabilities(save) {
 const schedule=globalBehavior(save,'ScheduleManager')?.templateData?.schedules;
 const proxyGroup=save.gameObjects.find(g=>g.name==='MinionAssignablesProxy');
 return findDuplicants(save).filter(d=>d.identity.model?.name==='Minion').map(d=>{
  let reason='';
  try {
   assertTemplate(d.object);
   const proxy=proxyGroup?.gameObjects.find(o=>behavior(o,'KPrefabID')?.templateData?.InstanceID===d.identity.assignableProxy?.id);
   const proxyFields={KPrefabID:['InstanceID','serializedTags'],Ownables:[],Equipment:[],MinionAssignablesProxy:['target_instance_id']};
   if(!proxy || proxy.behaviors.some(b=>!proxyFields[b.name]||Object.keys(b.templateData||{}).some(key=>!proxyFields[b.name].includes(key))||b.extraRaw?.byteLength||b.extraData!==undefined))throw new Error('模板分配代理格式暂不支持新增');
   if(behavior(proxy,'MinionAssignablesProxy')?.templateData?.target_instance_id!==behavior(d.object,'KPrefabID').templateData.InstanceID)throw new Error('模板与分配代理关联不一致');
   if(!schedule?.length)throw new Error('存档缺少日程表');
  }catch(error){reason=error.message;}
  return {id:`${d.groupIndex}:${d.objectIndex}`,enabled:!reason,reason};
 });
}
function maxInstanceId(save) {
 let max=0;
 const walk=value=>{
  if(!value||typeof value!=='object'||value instanceof ArrayBuffer)return;
  if(Number.isInteger(value.InstanceID))max=Math.max(max,value.InstanceID);
  for(const child of Object.values(value))walk(child);
 };
 walk(save.gameObjects);return max;
}
export function applyDuplicantAdditions(save, additions = [], catalog) {
 if(!Array.isArray(additions)||additions.length>20)throw new Error('新增复制人列表无效（每次最多 20 名）');
 if(!additions.length)return save;
 const result={...save,header:structuredClone(save.header),settings:{...save.settings},gameObjects:save.gameObjects.map(g=>({...g,gameObjects:[...g.gameObjects]}))};
 const donors=new Map(findDuplicants(save).map(d=>[`${d.groupIndex}:${d.objectIndex}`,d]));
 const capabilities=creationCapabilities(save);
 const seen=new Set();
 let nextId=Math.max(save.settings.nextUniqueID,maxInstanceId(save)+1);
 const globalGroup=result.gameObjects.find(g=>g.name==='SaveGame');
 globalGroup.gameObjects=globalGroup.gameObjects.map(o=>({...o,behaviors:o.behaviors.map(b=>b.name==='ScheduleManager'?structuredClone(b):b)}));
 for(const addition of additions) {
  if(!addition || typeof addition.id!=='string'||!addition.id.startsWith('new:')||seen.has(addition.id))throw new Error('新增复制人编号无效或重复');
  seen.add(addition.id);
  const donor=donors.get(addition.templateId);
  if(!donor || !capabilities.find(c=>c.id===addition.templateId)?.enabled)throw new Error(capabilities.find(c=>c.id===addition.templateId)?.reason||'普通复制人模板无效');
  if(!Number.isSafeInteger(nextId)||nextId+2>=2147483647)throw new Error('对象编号已达到上限');
  const dupeId=nextId++,proxyId=nextId++;
  const object=structuredClone(donor.object);
  const identity=behavior(object,'MinionIdentity').templateData;
  const clock=globalBehavior(save,'GameClock')?.templateData;
  identity.arrivalTime=Math.fround((clock?.cycle??save.header.gameInfo.numberOfCycles)*600+(clock?.timeSinceStartOfCycle||0));
  identity.assignableProxy.id=proxyId;
  const prefab=behavior(object,'KPrefabID').templateData;
  prefab.InstanceID=dupeId;prefab.serializedTags=[];
  const state=Buffer.alloc(12);state.writeInt32LE(Buffer.from(behavior(object,'StateMachineController').extraRaw).readInt32LE(0));state.writeInt32LE(4,4);
  behavior(object,'StateMachineController').extraRaw=state.buffer.slice(state.byteOffset,state.byteOffset+state.byteLength);
  // NavType Floor (0), no distance history. Native Deserialize initializes
  // all nav types then restores this dictionary; paths are runtime state.
  behavior(object,'Navigator').extraRaw=new ArrayBuffer(5);
  const storage=behavior(object,'Storage');if(storage)storage.extraData=[];
  const effects=behavior(object,'Klei.AI.Effects')?.templateData;
  if(effects){effects.saveLoadEffects=[];effects.saveLoadImmunities=[];}
  const modifiers=behavior(object,'MinionModifiers').extraData;
  modifiers.sicknesses=[];
  const reset={HitPoints:100,ImmuneLevel:100,Breath:100,Stress:0,Toxicity:0,Temperature:310.15,Decor:0,RadiationBalance:0,Bladder:0,Stamina:100,Calories:4000000,FoodPoisoning:0,SlimeLung:0,PollenGerms:0,ZombieSpores:0,RadiationSickness:0};
  for(const amount of modifiers.amounts)if(amount.name in reset)amount.value.value=Math.fround(reset[amount.name]);
  const element=behavior(object,'PrimaryElement')?.templateData;if(element){element.diseaseID.hash=0;element.diseaseCount=0;element._Temperature=Math.fround(310.15);}
  const oxygen=behavior(object,'OxygenBreather')?.templateData;if(oxygen)oxygen.accumulatedCO2=0;
  const clothing=behavior(object,'ClothingWearer')?.templateData;if(clothing)clothing.currentClothing=null;
  const wearable=behavior(object,'WearableAccessorizer')?.templateData;
  if(wearable){wearable.clothingItems=[];wearable.joyResponsePermitId=null;wearable.wearables=wearable.wearables.filter(([slot])=>slot===1);}
  const resume=behavior(object,'MinionResume').templateData;resume.currentHat=null;resume.targetHat=null;resume.currentRole='NoRole';resume.targetRole='NoRole';
  const clear=behavior(object,'Clearable')?.templateData;if(clear)clear.isMarkedForClear=false;
  const group=result.gameObjects[donor.groupIndex];
  const index=group.gameObjects.length;group.gameObjects.push(object);
  const defaults=describeDuplicants(result).find(d=>d.id===`${donor.groupIndex}:${index}`);
  const edit={...defaults,...addition,id:defaults.id};
  // Creation always starts with clean health. DTO values can customize the
  // same supported fields, validated by the regular duplicant editor.
  const edited=applyEdits(result,[edit],catalog);
  group.gameObjects[index]=edited.gameObjects[donor.groupIndex].gameObjects[index];
  const proxyGroup=result.gameObjects.find(g=>g.name==='MinionAssignablesProxy');
  const originalProxy=save.gameObjects.find(g=>g.name==='MinionAssignablesProxy').gameObjects.find(o=>behavior(o,'KPrefabID').templateData.InstanceID===donor.identity.assignableProxy.id);
  const proxy=structuredClone(originalProxy);
  behavior(proxy,'KPrefabID').templateData.InstanceID=proxyId;behavior(proxy,'KPrefabID').templateData.serializedTags=[];
  behavior(proxy,'MinionAssignablesProxy').templateData.target_instance_id=dupeId;
  proxyGroup.gameObjects.push(proxy);
  const schedules=globalBehavior(result,'ScheduleManager').templateData.schedules;
  const schedule=schedules.find(s=>s.assigned.some(a=>a.id===behavior(donor.object,'KPrefabID').templateData.InstanceID))||schedules[0];
  schedule.assigned.push({id:dupeId});
 }
 result.settings.nextUniqueID=nextId;
 result.header.gameInfo.numberOfDuplicants=findDuplicants(result).length;
 return result;
}
