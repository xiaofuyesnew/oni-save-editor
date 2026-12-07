import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { discoverSaves } from '../src/saves.js';
import { parseDocument, writeDocument } from '../src/parser.js';
import { findDuplicants, describeDuplicants, applyEdits, behavior } from '../src/duplicants.js';
import { applyDuplicantAdditions, creationCapabilities } from '../src/duplicant-creation.js';
import { applyColonyEdits, describeColony, globalBehavior, availableSkills, skillPoints, experienceForPoints, normalizeSelection } from '../src/progression.js';
import { describeWorlds } from '../src/geysers.js';
import { getCatalog, readTranslations } from '../src/catalog.js';
import { createApp } from '../src/server.js';
const catalog=getCatalog(),strings=readTranslations(catalog.gameDir||'');
const entries=(await discoverSaves()).saves;
const references=process.env.ONI_TEST_SAVE?[{path:process.env.ONI_TEST_SAVE,name:'reference'}]:[entries[0],entries.find(e=>e.info.saveMinorVersion===37),[...entries].sort((a,b)=>b.size-a.size)[0]].filter((e,i,a)=>e&&a.findIndex(x=>x?.path===e.path)===i);
test('skill point thresholds and prerequisite changes',()=>{
 assert.equal(skillPoints(0),0);assert.equal(skillPoints(150000),15);
 for(let i=1;i<=70;i++)assert.ok(skillPoints(Math.fround(experienceForPoints(i)))>=i);
 const specs=[{id:'a',requires:[]},{id:'b',requires:['a']},{id:'c',requires:['b']}];
 assert.deepEqual(new Set(normalizeSelection(['c'],[],specs)),new Set(['a','b','c']));
 assert.deepEqual(normalizeSelection(['b','c'],['a','b','c'],specs),[]);
 assert.deepEqual(normalizeSelection(['c'],['c'],specs,['c']),['c']);
 assert.throws(()=>normalizeSelection([],['c'],specs,['c']),/赠送/);
 assert.throws(()=>normalizeSelection(['fake'],[],specs),/不支持/);
});
test('skill catalog uses native model, DLC and prerequisite restrictions',()=>{
 for(const dlcIds of [[],['EXPANSION1_ID'],['EXPANSION1_ID','DLC3_ID','DLC5_ID']]) {
  const save={header:{gameInfo:{dlcIds}}};
  for(const model of ['Minion','BionicMinion']) {
   const specs=availableSkills(save,model,catalog),ids=new Set(specs.map(s=>s.id));
   for(const spec of specs)for(const r of spec.requires)assert.ok(ids.has(r),`${spec.id} requires unavailable ${r}`);
   assert.ok(specs.every(s=>s.model===model));
   if(model==='Minion') {
    assert.equal(ids.has('Researching3'),!dlcIds.includes('EXPANSION1_ID'));
    assert.equal(ids.has('Swimming2'),dlcIds.includes('DLC5_ID'));
    assert.deepEqual(specs.find(s=>s.id==='ThermalSuits').requires,dlcIds.includes('EXPANSION1_ID')?['Hauling1','RocketPiloting1']:['Hauling1']);
   }
  }
 }
});
for(const reference of references)test(`四项功能的真实存档验证：${reference.name}`,async t=>{
 const bytes=await readFile(reference.path),document=parseDocument(bytes),save=document.save,snapshot=structuredClone(save);
 const dupes=describeDuplicants(save),colony=describeColony(save,strings);
 await t.test('unchanged skills, interests and colony preserve every original byte',()=>{
  assert.deepEqual(writeDocument(document,applyColonyEdits(applyEdits(save,dupes,catalog),colony,strings)),bytes);
 });
 await t.test('reordered selections preserve every original byte and resume fields',()=>{
  const edits=structuredClone(dupes);
  for(const d of edits){d.masteredSkills.reverse();d.interests.reverse();d.forbiddenFoods?.reverse();}
  assert.deepEqual(writeDocument(document,applyEdits(save,edits,catalog)),bytes);
 });
 await t.test('skills add dependencies and experience; removal cascades; gifted skills remain',()=>{
  const edits=structuredClone(dupes);const d=edits.find(d=>d.model==='Minion');
  const spec=availableSkills(save,d.model,catalog).find(s=>s.id==='Engineering1');
  d.masteredSkills=[...new Set([...d.masteredSkills,spec.id])];d.totalExperience=0;
  const applied=applyEdits(save,edits,catalog),changed=describeDuplicants(applied).find(e=>e.id===d.id);
  for(const id of ['Engineering1','Technicals1','Technicals2','Hauling1','Hauling2'])assert.ok(changed.masteredSkills.includes(id));
  assert.ok(skillPoints(changed.totalExperience)>=changed.masteredSkills.length-changed.grantedSkills.length);
  assert.deepEqual(changed.grantedSkills,d.grantedSkills);
  assert.deepEqual(parseDocument(writeDocument(document,applied)).save,applied);
  const remove=describeDuplicants(applied);const r=remove.find(e=>e.id===d.id);r.masteredSkills=r.masteredSkills.filter(id=>id!=='Technicals1');
  const removed=describeDuplicants(applyEdits(applied,remove,catalog)).find(e=>e.id===d.id);
  assert.ok(!removed.masteredSkills.includes('Engineering1'));assert.ok(!removed.masteredSkills.includes('Technicals2'));
  if(d.grantedSkills.length){const invalid=structuredClone(dupes);invalid.find(e=>e.id===d.id).masteredSkills=[];assert.throws(()=>applyEdits(save,invalid,catalog),/赠送/);}
 });
 await t.test('interest editing preserves unknown hashes and other resume fields',()=>{
  const edits=structuredClone(dupes),d=edits.find(d=>d.model==='Minion'),spec=catalog.interests.find(i=>i.id==='Research');
  d.interests=d.interests.filter(i=>i.hash!==spec.hash);d.interests.push({hash:spec.hash,value:2.5});
  const result=applyEdits(save,edits,catalog);const after=describeDuplicants(result).find(e=>e.id===d.id);
  assert.ok(after.interests.some(i=>i.hash===spec.hash&&i.value===2.5));assert.deepEqual(after.masteredSkills,d.masteredSkills);
  assert.deepEqual(parseDocument(writeDocument(document,result)).save,result);
  d.interests.push({hash:12345,value:1});assert.throws(()=>applyEdits(save,edits,catalog),/未知/);
 });
 if(dupes.some(d=>d.model==='BionicMinion'))await t.test('bionic skills use their own graph, with ordinary skills rejected',()=>{
  const edits=structuredClone(dupes),d=edits.find(d=>d.model==='BionicMinion');
  d.masteredSkills=[...new Set([...d.masteredSkills,'BionicsC3'])];
  const result=applyEdits(save,edits,catalog),after=describeDuplicants(result).find(e=>e.id===d.id);
  for(const id of ['BionicsC3','BionicsC2','BionicsC1','BionicsB2','BionicsB1'])assert.ok(after.masteredSkills.includes(id));
  assert.deepEqual(parseDocument(writeDocument(document,result)).save,result);
  d.masteredSkills.push('Engineering1');assert.throws(()=>applyEdits(save,edits,catalog),/不支持/);
 });
 await t.test('new ordinary duplicants get independent IDs, empty storage/state, clean health and a schedule',()=>{
  const cap=creationCapabilities(save).find(c=>c.enabled);assert.ok(cap);
  const result=applyDuplicantAdditions(save,[{id:'new:a',templateId:cap.id,name:'新增甲'},{id:'new:b',templateId:cap.id,name:'新增乙'}],catalog);
  const found=findDuplicants(result),added=found.filter(d=>['新增甲','新增乙'].includes(d.identity.name)),donor=findDuplicants(save).find(d=>`${d.groupIndex}:${d.objectIndex}`===cap.id);
  assert.equal(found.length,dupes.length+2);assert.equal(result.header.gameInfo.numberOfDuplicants,dupes.length+2);
  const ids=new Set();for(const group of result.gameObjects)for(const o of group.gameObjects){const id=behavior(o,'KPrefabID')?.templateData?.InstanceID;if(id!==undefined){assert.ok(!ids.has(id));ids.add(id);}}
  for(const d of added){
   const id=behavior(d.object,'KPrefabID').templateData.InstanceID;
   assert.deepEqual(d.object.position,donor.object.position);assert.ok(id>=save.settings.nextUniqueID);
   assert.deepEqual(behavior(d.object,'Storage').extraData,[]);assert.equal(behavior(d.object,'StateMachineController').extraRaw.byteLength,12);
   assert.equal(behavior(d.object,'Navigator').extraRaw.byteLength,5);assert.equal(behavior(d.object,'ClothingWearer').templateData.currentClothing,null);
   assert.deepEqual(behavior(d.object,'Klei.AI.Effects').templateData.saveLoadImmunities,[]);
   assert.equal(behavior(d.object,'MinionModifiers').extraData.amounts.find(a=>a.name==='HitPoints').value.value,100);
   const proxy=result.gameObjects.find(g=>g.name==='MinionAssignablesProxy').gameObjects.find(o=>behavior(o,'KPrefabID').templateData.InstanceID===d.identity.assignableProxy.id);
   assert.equal(behavior(proxy,'MinionAssignablesProxy').templateData.target_instance_id,id);
   assert.equal(globalBehavior(result,'ScheduleManager').templateData.schedules.filter(s=>s.assigned.some(a=>a.id===id)).length,1);
  }
  const output=writeDocument(document,result),reopened=parseDocument(output);assert.deepEqual(reopened.save,result);
  assert.deepEqual(reopened.save.simData,save.simData);assert.deepEqual(reopened.save.templates,save.templates);
  assert.deepEqual(output.subarray(16+output.readUInt32LE(4),reopened.bodyOffset),bytes.subarray(16+bytes.readUInt32LE(4),document.bodyOffset));
  assert.throws(()=>applyDuplicantAdditions(save,[{id:'new:a',templateId:'missing'}],catalog),/模板/);
  const bionic=dupes.find(d=>d.model!=='Minion');if(bionic)assert.throws(()=>applyDuplicantAdditions(save,[{id:'new:b',templateId:bionic.id}],catalog),/模板/);
 });
 await t.test('research dependency completion, reset, queue cleanup and printing countdown',()=>{
  const edit=structuredClone(colony);const target=edit.techs.find(t=>t.id==='FinerDining');assert.ok(target);target.complete=true;
  edit.printing={remainingSeconds:0,available:true};
  const result=applyColonyEdits(save,edit,strings),after=describeColony(result,strings);
  assert.ok(after.techs.find(t=>t.id==='FinerDining').complete);assert.ok(after.techs.find(t=>t.id==='FineDining').complete);assert.ok(after.techs.find(t=>t.id==='FarmingTech').complete);
  assert.deepEqual(after.printing,{remainingSeconds:0,available:true});assert.equal(globalBehavior(result,'Immigration').templateData.spawnIdx,globalBehavior(save,'Immigration').templateData.spawnIdx);
  const cancel=structuredClone(after);cancel.techs.find(t=>t.id==='FarmingTech').complete=false;cancel.printing.remainingSeconds=1200;
  const reset=applyColonyEdits(result,cancel,strings),resetDto=describeColony(reset,strings);
  for(const id of ['FarmingTech','FineDining','FinerDining']){assert.equal(resetDto.techs.find(t=>t.id===id).complete,false);assert.ok(resetDto.techs.find(t=>t.id===id).progress.every(p=>p.value===0));}
  assert.equal(resetDto.printing.available,false);assert.deepEqual(parseDocument(writeDocument(document,reset)).save,reset);
  const active=colony.techs.find(t=>t.id===colony.targetResearchId);
  if(active){const finish=structuredClone(colony);finish.techs.find(t=>t.id===active.id).complete=true;const finished=applyColonyEdits(save,finish,strings);assert.equal(describeColony(finished).targetResearchId,'');}
  for(const remainingSeconds of [-1,NaN,Infinity,600001])assert.throws(()=>applyColonyEdits(save,{printing:{remainingSeconds}},strings),/等待/);
 });
 assert.deepEqual(save,snapshot);assert.deepEqual(await readFile(reference.path),bytes);
});
test('HTTP combined export includes all four features plus a geyser', {skip:!references.length},async()=>{
 const app=createApp();await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${app.address().port}`;
 try{
  const bytes=await readFile(references[0].path),document=parseDocument(bytes);
  const data=await (await fetch(`${base}/api/upload`,{method:'POST',headers:{'X-Filename':'test.sav'},body:bytes})).json();
  const cap=data.duplicantCreation.find(c=>c.enabled),dupe=data.duplicants.find(d=>d.id===cap.id);dupe.masteredSkills.push('Engineering1');
  const addition={...structuredClone(dupe),id:'new:http',templateId:cap.id,name:'HTTP新增'};
  addition.amounts.forEach(a=>{if(a.id==='Breath')a.value=100;});
  data.colony.printing={remainingSeconds:0,available:true};data.colony.techs.find(t=>t.id==='FinerDining').complete=true;
  const world=describeWorlds(document.save)[0],type=catalog.geyserTypes.find(t=>t.id==='steam');
  const geyser={id:'new:http-geyser',typeId:type.id,name:'组合泉',worldId:world.id,x:10,y:10,studied:true,uncovered:true,rate:type.rate[0],eruptionPeriod:type.iterationLength[0],eruptionDuration:type.iterationLength[0]*type.iterationPercent[0],activeCycles:type.yearLength[0]*type.yearPercent[0]/600,dormantCycles:type.yearLength[0]*(1-type.yearPercent[0])/600};
  const response=await fetch(`${base}/api/export`,{method:'POST',body:JSON.stringify({sessionId:data.sessionId,duplicants:data.duplicants,duplicantAdditions:[addition],colony:data.colony,geysers:{additions:[geyser]}})});
  assert.equal(response.status,200,response.status===200?'':await response.text());
  const output=parseDocument(Buffer.from(await response.arrayBuffer()));assert.equal(describeDuplicants(output.save).length,data.duplicants.length+1);
  assert.equal(describeColony(output.save).printing.available,true);
  const noOp=await fetch(`${base}/api/export`,{method:'POST',body:JSON.stringify({sessionId:data.sessionId})});assert.deepEqual(Buffer.from(await noOp.arrayBuffer()),bytes);
 }finally{await new Promise(resolve=>app.close(resolve));}
});
