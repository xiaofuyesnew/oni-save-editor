import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { discoverSaves } from '../src/saves.js';
import { parseDocument, writeDocument } from '../src/parser.js';
import { applyGeyserEdits, describeGeysers, describeWorlds, findGeysers, geyserCapabilities, defaultGeyserValues, resample } from '../src/geysers.js';
import { geyserTypes } from '../src/geyser-types.js';
import { behavior, describeDuplicants, applyEdits } from '../src/duplicants.js';
import { getCatalog } from '../src/catalog.js';
import { createApp } from '../src/server.js';

const types = geyserTypes();
const discovered = await discoverSaves();
const entries = process.env.ONI_TEST_SAVE ? [{ path: process.env.ONI_TEST_SAVE, name: '自定义' }] : [discovered.saves[0], discovered.saves.find(s => s.info.saveMinorVersion === 37), [...discovered.saves].sort((a,b) => b.size - a.size)[0]].filter((s,i,list) => s && list.findIndex(o => o?.path === s.path) === i);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 0.00002 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
function freePosition(save, type, excludedId) {
  const worlds = describeWorlds(save), geysers = describeGeysers(save);
  for (const world of worlds) for (let y = 5; y + type.height < world.height; y += 8) for (let x = 5; x + type.width < world.width; x += 8) {
    if (!geysers.some(g => g.id !== excludedId && g.worldId === world.id && Math.abs(g.x - x) < 5 && Math.abs(g.y - y) < 5)) return { worldId: world.id, x, y };
  }
  throw new Error('没有可用测试坐标');
}
test('native resampling matches known game values, with finite endpoints', () => {
  near(resample(0.4370196461677551, [1000, 2000]), 1478.9998779296875);
  assert.equal(resample(0.5, [200, 400]), 300);
  for (const t of types) for (const range of [t.rate,t.iterationLength,t.iterationPercent,t.yearLength,t.yearPercent]) for (const roll of [0,0.5,1]) assert.ok(Number.isFinite(resample(roll,range)));
  assert.equal(types.length, 27);
});
for (const entry of entries) {
  test(`泉／火山新增与编辑：${entry.name}`, async t => {
    const bytes = await readFile(entry.path), originalHash = hash(bytes), doc = parseDocument(bytes), snapshot = structuredClone(doc.save);
    const original = describeGeysers(doc.save), caps = geyserCapabilities(doc.save);
    if (caps.reason) return t.skip(caps.reason);
    await t.test('no changes preserve original bytes', () => assert.deepEqual(writeDocument(doc, applyGeyserEdits(doc.save)), bytes));
    await t.test('edits update native rolls, move coordinates, and preserve unrelated objects', () => {
      if (!original.length) return;
      const g = original[0], type = types.find(t => t.id === g.typeId); if (!type) return;
      const edit = { ...g, ...freePosition(doc.save,type,g.id), name: '已编辑的泉', studied: true, uncovered: true, ...defaultGeyserValues(type), rate: (type.rate[0] + type.rate[1]) / 2 };
      const edited = applyGeyserEdits(doc.save,{edits:[edit]});
      const reopened = parseDocument(writeDocument(doc,edited));
      assert.deepEqual(reopened.save,edited);
      const actual = describeGeysers(reopened.save).find(o => o.id === g.id);
      for (const key of ['rate','eruptionPeriod','eruptionDuration','activeCycles','dormantCycles']) near(actual[key],edit[key]);
      assert.equal(actual.name,edit.name);assert.equal(actual.studied,true);assert.equal(actual.x,edit.x);
      const config = findGeysers(reopened.save).find(o => o.id === g.id).config;
      near(resample(config.rateRoll,type.rate),edit.rate);
      assert.deepEqual(describeDuplicants(reopened.save),describeDuplicants(doc.save));
      for (let gi=0;gi<doc.save.gameObjects.length;gi++) for (let oi=0;oi<doc.save.gameObjects[gi].gameObjects.length;oi++) {
        if (`geyser:${gi}:${oi}` === g.id) continue;
        const a=doc.objects.get(`${doc.save.gameObjects[gi].name}:${oi}`), b=reopened.objects.get(`${doc.save.gameObjects[gi].name}:${oi}`);
        assert.deepEqual(doc.body.subarray(a.start,a.end),reopened.body.subarray(b.start,b.end));
      }
    });
    await t.test('new existing and absent types have fresh IDs, correct group lengths and blank state machines', () => {
      const existingType = caps.types.find(t => t.existing) || caps.types[0];
      const absentType = caps.types.find(t => !t.existing && t.id.includes('volcano')) || caps.types.find(t => !t.existing) || existingType;
      const first={typeId:existingType.id,name:'新增泉',...freePosition(doc.save,existingType),...defaultGeyserValues(existingType),studied:false,uncovered:true};
      const firstSave=applyGeyserEdits(doc.save,{additions:[first]});
      const second={typeId:absentType.id,name:'新增火山',...freePosition(firstSave,absentType),...defaultGeyserValues(absentType),studied:true,uncovered:true};
      const dupeEdits=describeDuplicants(doc.save);if(dupeEdits.length)dupeEdits[0].name='复制人与泉同时修改';
      const base=applyEdits(doc.save,dupeEdits,getCatalog());
      const edited=applyGeyserEdits(base,{additions:[first,second]});
      const output=writeDocument(doc,edited), reopened=parseDocument(output);
      assert.deepEqual(reopened.save,edited);
      assert.equal(describeGeysers(reopened.save).length,original.length+2);
      const added=findGeysers(reopened.save).filter(g=>['新增泉','新增火山'].includes(behavior(g.object,'UserNameable').templateData.savedName));
      const ids=added.map(g=>behavior(g.object,'KPrefabID').templateData.InstanceID);
      assert.equal(new Set(ids).size,2);assert.ok(ids.every(id=>id>=doc.save.settings.nextUniqueID));assert.equal(reopened.save.settings.nextUniqueID,Math.max(...ids)+1);
      for(const g of added){const raw=Buffer.from(behavior(g.object,'StateMachineController').extraRaw);assert.equal(raw.length,12);assert.ok(raw.readInt32LE(0)>=12);assert.equal(raw.readInt32LE(4),4);assert.equal(raw.readInt32LE(8),0);}
      assert.deepEqual(doc.bytes.subarray(0,doc.bodyOffset),output.subarray(0,reopened.bodyOffset));
      assert.deepEqual(reopened.save.simData,doc.save.simData);assert.deepEqual(reopened.save.gameData,doc.save.gameData);
      const touchedDupe=dupeEdits[0]?.id;
      for(let gi=0;gi<doc.save.gameObjects.length;gi++)for(let oi=0;oi<doc.save.gameObjects[gi].gameObjects.length;oi++){
        if(`${gi}:${oi}`===touchedDupe)continue;
        const key=`${doc.save.gameObjects[gi].name}:${oi}`,a=doc.objects.get(key),b=reopened.objects.get(key);
        assert.deepEqual(doc.body.subarray(a.start,a.end),reopened.body.subarray(b.start,b.end));
      }
    });
    await t.test('invalid additions fail without mutating the source', () => {
      const type=caps.types[0]; const valid={typeId:type.id,name:'验证',...freePosition(doc.save,type),...defaultGeyserValues(type),studied:false,uncovered:true};
      for(const changes of [{name:''},{rate:Infinity},{rate:0},{eruptionPeriod:0},{eruptionDuration:valid.eruptionPeriod*2},{activeCycles:-1},{dormantCycles:Infinity},{worldId:9999},{x:-1},{y:1.5},{x:100000},{typeId:'unsupported'},{studied:'yes'}]) assert.throws(()=>applyGeyserEdits(doc.save,{additions:[{...valid,...changes}]}));
      assert.throws(()=>applyGeyserEdits(doc.save,{additions:[valid,valid]}),/重叠/);
      assert.throws(()=>applyGeyserEdits(doc.save,{additions:Array(101).fill(valid)}),/100/);
      if(original.length){const g=original[0];assert.throws(()=>applyGeyserEdits(doc.save,{edits:[g,g]}),/重复/);assert.throws(()=>applyGeyserEdits(doc.save,{edits:[{...g,typeId:'different'}]}),/类型/);}
      const incompatible=structuredClone(doc.save);incompatible.templates=incompatible.templates.filter(t=>t.name!=='Geyser');assert.throws(()=>applyGeyserEdits(incompatible,{additions:[valid]}),/组件模板/);
      assert.deepEqual(doc.save,snapshot);
    });
    assert.deepEqual(doc.save,snapshot);assert.equal(hash(await readFile(entry.path)),originalHash);
  });
}
test('all DLC-permitted types can be created together without ID collisions', {skip:!entries.length}, async()=>{
 const doc=parseDocument(await readFile(entries[0].path)),caps=geyserCapabilities(doc.save),world=describeWorlds(doc.save)[0];
 assert.equal(caps.reason,'');
 const occupied=describeGeysers(doc.save).filter(g=>g.worldId===world.id);
 const additions=[];
 for(const type of caps.types){
  let position;
  for(let y=5;y<world.height-5&&!position;y+=8)for(let x=5;x<world.width-5;x+=8){
   if(![...occupied,...additions].some(g=>Math.abs(g.x-x)<6&&Math.abs(g.y-y)<6)){position={worldId:world.id,x,y};break;}
  }
  assert.ok(position);
  additions.push({typeId:type.id,name:`类型检查-${type.id}`,...position,...type.defaults,studied:false,uncovered:true});
 }
 const lowCounter={...doc.save,settings:{...doc.save.settings,nextUniqueID:1}};
 const edited=applyGeyserEdits(lowCounter,{additions});
 const reopened=parseDocument(writeDocument(doc,edited));
 const actual=describeGeysers(reopened.save).filter(g=>g.name.startsWith('类型检查-'));
 assert.equal(actual.length,caps.types.length);assert.equal(new Set(actual.map(g=>g.instanceId)).size,actual.length);
 for(const original of doc.save.gameObjects.flatMap(g=>g.gameObjects))assert.ok(!actual.some(g=>g.instanceId===behavior(original,'KPrefabID')?.templateData.InstanceID));
 const restricted={...doc.save,header:{...doc.save.header,gameInfo:{...doc.save.header.gameInfo,dlcIds:[]}}};
 const forbidden=caps.types.find(t=>t.requiredDlc&&!t.existing);
 if(forbidden)assert.throws(()=>applyGeyserEdits(restricted,{additions:[additions.find(g=>g.typeId===forbidden.id)]}),/DLC/);
});
test('HTTP exposes types/worlds and validates additions before download', {skip:!entries.length}, async()=>{
 const app=createApp();await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${app.address().port}`;
 try{
  const bytes=await readFile(entries[0].path);const response=await fetch(`${url}/api/upload`,{method:'POST',headers:{'X-Filename':'geyser-test.sav'},body:bytes});assert.equal(response.status,200);const data=await response.json();
  assert.ok(data.worlds.length);assert.ok(data.geyserCapabilities.types.length);
  const type=data.geyserCapabilities.types.find(t=>t.id==='molten_iron')||data.geyserCapabilities.types[0];
  const addition={typeId:type.id,name:'网页新增火山',...freePosition(parseDocument(bytes).save,type),...type.defaults,studied:true,uncovered:true};
  const post=geyser=>fetch(`${url}/api/export`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:data.sessionId,geysers:{additions:[geyser]}})});
  assert.equal((await post({...addition,x:-1})).status,400);
  const good=await post(addition);assert.equal(good.status,200);const saved=parseDocument(Buffer.from(await good.arrayBuffer()));assert.equal(describeGeysers(saved.save).filter(g=>g.name===addition.name).length,1);
  const unchanged=await fetch(`${url}/api/export`,{method:'POST',body:JSON.stringify({sessionId:data.sessionId})});assert.deepEqual(Buffer.from(await unchanged.arrayBuffer()),bytes);
 }finally{await new Promise(resolve=>app.close(resolve));}
});
