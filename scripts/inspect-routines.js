import { readFile } from 'node:fs/promises';
import { discoverSaves } from '../src/saves.js';
import { parseDocument } from '../src/parser.js';
import { findDuplicants, behavior } from '../src/duplicants.js';
import { globalBehavior } from '../src/progression.js';
import { getCatalog, readTranslations } from '../src/catalog.js';
const entries=(await discoverSaves()).saves;
const refs=[entries[0],entries.find(e=>e.info.saveMinorVersion===37),[...entries].sort((a,b)=>b.size-a.size)[0]].filter((e,i,a)=>e&&a.findIndex(x=>x?.path===e.path)===i);
for(const ref of refs){
 const save=parseDocument(await readFile(ref.path)).save;
 console.log(JSON.stringify({name:ref.name,schedules:globalBehavior(save,'ScheduleManager')?.templateData?.schedules.map(s=>({...s,blocks:s.blocks.map(b=>b.GroupId)})),foods:findDuplicants(save).map(d=>({name:d.identity.name,food:behavior(d.object,'ConsumableConsumer')?.templateData})).filter(d=>d.food?.forbiddenTagSet?.length||d.food?.forbiddenTags?.length),edibles:save.gameObjects.filter(g=>g.gameObjects.some(o=>behavior(o,'Edible'))).map(g=>g.name)}));
}
const strings=readTranslations(getCatalog().gameDir||'');
for(const [key,value]of strings)if(/^STRINGS\.DUPLICANTS\.CHOREGROUPS\..*\.NAME$/.test(key))console.log(key+' = '+value);
