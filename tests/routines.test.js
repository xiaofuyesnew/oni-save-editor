import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { discoverSaves } from '../src/saves.js';
import { parseDocument, writeDocument } from '../src/parser.js';
import { describeDuplicants, applyEdits, findDuplicants, behavior } from '../src/duplicants.js';
import { describeSchedules, applyScheduleEdits, describeRoutine, applyRoutine } from '../src/routines.js';
import { choreTypes } from '../src/routine-data.js';
import { hashString, globalBehavior } from '../src/progression.js';
import { applyDuplicantAdditions, creationCapabilities } from '../src/duplicant-creation.js';
import { getCatalog } from '../src/catalog.js';
const catalog=getCatalog();
const entries=(await discoverSaves()).saves;
const refs=process.env.ONI_TEST_SAVE?[{name:'reference',path:process.env.ONI_TEST_SAVE}]:[entries[0],entries.find(e=>e.info.saveMinorVersion===37),[...entries].sort((a,b)=>b.size-a.size)[0]].filter((e,i,a)=>e&&a.findIndex(x=>x?.path===e.path)===i);

test('native work group hashes and priority range; unknown records stay intact',()=>{
 assert.equal(hashString('SelfChargingElectrobank'),-705153941);
 const spec=choreTypes().find(t=>t.id==='Dig');
 const object={behaviors:[{name:'MinionIdentity',templateData:{model:{name:'Minion'}}},{name:'ChoreConsumer',templateData:{choreGroupPriorities:[[{hash:spec.hash,unknown:'key'},{priority:3,unknown:'value'}],[{hash:42},{priority:9}]]}}]};
 const save={header:{gameInfo:{saveMajorVersion:7,saveMinorVersion:38}},gameObjects:[]},before=describeRoutine(save,object);
 for(const priority of [0,1,2,3,4,5]){const clone=structuredClone(object);applyRoutine(save,clone,{priorities:[{hash:spec.hash,priority},before.priorities[1]]},before);assert.equal(behavior(clone,'ChoreConsumer').templateData.choreGroupPriorities[0][1].priority,priority);assert.equal(behavior(clone,'ChoreConsumer').templateData.choreGroupPriorities[0][1].unknown,'value');}
 for(const priority of [-1,6,1.5,null,NaN])assert.throws(()=>applyRoutine(save,structuredClone(object),{priorities:[{hash:spec.hash,priority},before.priorities[1]]},before),/优先级/);
 assert.throws(()=>applyRoutine(save,structuredClone(object),{priorities:[before.priorities[0],{hash:42,priority:3}]},before),/未知/);
});
test('food edits retain unrelated consumables, tags, legacy field and model restrictions',()=>{
 for(const minor of [28,38]) {
  const field=minor<29?'forbiddenTags':'forbiddenTagSet';
  const tag={name:'ModConsumable',hash:hashString('ModConsumable'),custom:123};
  const object={behaviors:[{name:'MinionIdentity',templateData:{model:{name:'Minion'}}},{name:'ConsumableConsumer',templateData:{[field]:[tag],unrelated:true}}]};
  const save={header:{gameInfo:{saveMajorVersion:7,saveMinorVersion:minor}},gameObjects:[]},before=describeRoutine(save,object);
  const clone=structuredClone(object);applyRoutine(save,clone,{forbiddenFoods:['ModConsumable','BasicPlantFood']},before);
  assert.deepEqual(behavior(clone,'ConsumableConsumer').templateData[field],[tag,{name:'BasicPlantFood',hash:hashString('BasicPlantFood')}]);
  assert.ok(behavior(clone,'ConsumableConsumer').templateData.unrelated);
  for(const forbiddenFoods of [[],['fake','ModConsumable'],['ModConsumable','ModConsumable'],null])assert.throws(()=>applyRoutine(save,structuredClone(object),{forbiddenFoods},before),/限制/);
  const bionic=structuredClone(object);behavior(bionic,'MinionIdentity').templateData.model.name='BionicMinion';assert.throws(()=>applyRoutine(save,bionic,{forbiddenFoods:['ModConsumable','BasicPlantFood']},before),/普通/);
 }
});
test('multi-day schedules preserve unknown blocks, fields, stale refs and unresolved members',()=>{
 const blocks=Array.from({length:48},()=>({GroupId:'Worktime',name:'Custom work label',custom:'keep'}));
 blocks[0]={GroupId:'ModTime',name:'Mod block',custom:'keep'};
 const global={behaviors:[{name:'ScheduleManager',templateData:{lastHour:12,custom:'manager',schedules:[{name:'two days',alarmActivated:false,blocks,assigned:[{id:10,custom:'member'},{id:9999}],custom:'schedule'},{name:'target',alarmActivated:true,blocks:structuredClone(blocks),assigned:[],custom:'target'}]}}]};
 const dupe=id=>({behaviors:[{name:'MinionIdentity',templateData:{name:'D'+id}},{name:'KPrefabID',templateData:{InstanceID:id}}]});
 const save={gameObjects:[{name:'SaveGame',gameObjects:[global]},{name:'Minion',gameObjects:[dupe(10),dupe(11)]}]};
 const before=describeSchedules(save),edit=structuredClone(before);
 assert.ok(before.schedules[0].editable);assert.equal(before.assignments[1].scheduleId,null);
 edit.schedules[0].blocks[1]='Hygene';edit.assignments[0].scheduleId='1';
 const result=applyScheduleEdits(save,edit),raw=globalBehavior(result,'ScheduleManager').templateData;
 assert.deepEqual(raw.schedules[0].blocks[0],blocks[0]);assert.equal(raw.schedules[0].blocks[1].name,'洗浴');assert.equal(raw.schedules[0].blocks[1].custom,'keep');
 assert.deepEqual(raw.schedules[0].assigned,[{id:9999}]);assert.deepEqual(raw.schedules[1].assigned,[{id:10,custom:'member'}]);assert.equal(raw.custom,'manager');assert.equal(raw.lastHour,12);assert.equal(raw.schedules[0].custom,'schedule');
 assert.equal(describeSchedules(result).assignments[1].scheduleId,null);
 assert.deepEqual(globalBehavior(save,'ScheduleManager').templateData.schedules[0].blocks,blocks);
 const bad=structuredClone(before);bad.schedules[0].blocks[1]='ModTime';assert.throws(()=>applyScheduleEdits(save,bad),/未知/);
});
for(const ref of refs)test(`工作、饮食与作息的真实存档：${ref.name}`,async t=>{
 const bytes=await readFile(ref.path),document=parseDocument(bytes),save=document.save,snapshot=structuredClone(save);
 const dupes=describeDuplicants(save),schedules=describeSchedules(save);
 await t.test('unchanged full payload preserves original bytes',()=>{
  assert.deepEqual(writeDocument(document,applyEdits(applyScheduleEdits(save,schedules),dupes,catalog)),bytes);
 });
 await t.test('priorities, food bans, schedule settings and assignments survive binary round trip',()=>{
  const edits=structuredClone(dupes),d=edits.find(d=>d.model==='Minion');
  const dig=choreTypes().find(t=>t.id==='Dig');assert.ok(d.priorities.some(p=>p.hash===dig.hash));d.priorities.find(p=>p.hash===dig.hash).priority=5;
  d.forbiddenFoods=[...new Set([...d.forbiddenFoods,'BasicPlantFood','MushBar'])];
  const scheduleEdit=structuredClone(schedules);scheduleEdit.schedules[0].name='测试作息表';scheduleEdit.schedules[0].blocks[0]='Recreation';scheduleEdit.schedules[0].alarmActivated=!scheduleEdit.schedules[0].alarmActivated;
  if(scheduleEdit.schedules.length>1)scheduleEdit.assignments.find(a=>a.duplicantId===d.id).scheduleId=scheduleEdit.schedules[1].id;
  const applied=applyEdits(applyScheduleEdits(save,scheduleEdit),edits,catalog);
  const output=parseDocument(writeDocument(document,applied));assert.deepEqual(output.save,applied);
  const after=describeDuplicants(output.save).find(a=>a.id===d.id);assert.equal(after.priorities.find(p=>p.hash===dig.hash).priority,5);assert.ok(after.forbiddenFoods.includes('BasicPlantFood'));
  const raw=globalBehavior(output.save,'ScheduleManager').templateData.schedules;assert.equal(raw[0].blocks[0].name,'休息');assert.equal(raw[0].name,'测试作息表');
  const oldRaw=globalBehavior(save,'ScheduleManager').templateData.schedules;
  for(let i=0;i<raw.length;i++){assert.deepEqual(raw[i].tones,oldRaw[i].tones);assert.equal(raw[i].blocks.length,oldRaw[i].blocks.length);assert.equal(raw[i].isDefaultForBionics,oldRaw[i].isDefaultForBionics);assert.equal(raw[i].progressTimetableIdx,oldRaw[i].progressTimetableIdx);}
  if(raw.length>1)assert.equal(raw.filter(s=>s.assigned.some(a=>a.id===d.instanceId)).length,1);
  assert.deepEqual(output.save.simData,save.simData);
 });
 await t.test('new duplicants inherit changed personal rules and donor schedule',()=>{
  const cap=creationCapabilities(save).find(c=>c.enabled),edits=structuredClone(dupes),donor=edits.find(d=>d.id===cap.id);
  donor.priorities[0].priority=0;donor.forbiddenFoods=[...new Set([...donor.forbiddenFoods,'MushBar'])];
  const scheduleEdit=structuredClone(schedules);if(scheduleEdit.schedules.length>1)scheduleEdit.assignments.find(a=>a.duplicantId===cap.id).scheduleId='1';
  const scheduled=applyScheduleEdits(save,scheduleEdit),applied=applyEdits(scheduled,edits,catalog);
  const result=applyDuplicantAdditions(applied,[{id:'new:routines',templateId:cap.id,name:'继承工作与饮食'}],catalog);
  const added=describeDuplicants(result).find(d=>d.name==='继承工作与饮食');assert.deepEqual(added.priorities,donor.priorities);assert.deepEqual(added.forbiddenFoods,donor.forbiddenFoods);
  assert.equal(describeSchedules(result).assignments.find(a=>a.duplicantId===added.id).scheduleId,scheduleEdit.assignments.find(a=>a.duplicantId===cap.id).scheduleId);
  assert.deepEqual(parseDocument(writeDocument(document,result)).save,result);
 });
 await t.test('invalid schedules and assignments are rejected',()=>{
  for(const mutate of [s=>s.schedules[0].name='',s=>s.schedules[0].blocks.push('Worktime'),s=>s.schedules[0].blocks[0]='fake',s=>s.schedules[0].alarmActivated=1,s=>s.assignments[0].scheduleId='99',s=>s.assignments.push(s.assignments[0])]){const edit=structuredClone(schedules);mutate(edit);assert.throws(()=>applyScheduleEdits(save,edit));}
 });
 const bionic=schedules.schedules.find(s=>s.blocks.length===72);
 if(bionic)await t.test('72 segment bionic schedule stays three cycles',()=>{
  const edit=structuredClone(schedules);edit.schedules.find(s=>s.id===bionic.id).blocks[71]='Hygene';
  const result=applyScheduleEdits(save,edit);assert.equal(describeSchedules(result).schedules.find(s=>s.id===bionic.id).blocks.length,72);
  assert.deepEqual(parseDocument(writeDocument(document,result)).save,result);
 });
 assert.deepEqual(save,snapshot);assert.deepEqual(await readFile(ref.path),bytes);
});
