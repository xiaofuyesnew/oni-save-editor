import data from './progression-data.json' with { type: 'json' };
import { isDeepStrictEqual } from 'node:util';
import { normalizeSelection, skillPoints, experienceForPoints } from '../public/progression-rules.js';
export { normalizeSelection, skillPoints, experienceForPoints };
const behavior=(object,name)=>object.behaviors.find(b=>b.name===name);
export function hashString(value) {
  let hash = 0;
  for (const char of value.toLowerCase()) hash = (char.charCodeAt(0) + (hash << 6) + (hash << 16) - hash) | 0;
  return hash;
}
const groupLabels = { Mining:'挖掘',Building:'建造',Farming:'农业',Ranching:'畜牧',Research:'研究',Rocketry:'驾驶',Cooking:'烹饪',Art:'艺术',Hauling:'搬运',Suits:'服装',Technicals:'操作',Basekeeping:'整理',MedicalAid:'医疗',SwimmingSkills:'游泳',BionicSkills:'仿生技能' };
export function progressionCatalog(strings) {
  return {
    skills:data.skills.map(s=>({...s,label:strings.get(`STRINGS.DUPLICANTS.ROLES.${s.key}.NAME`)||s.id,description:strings.get(`STRINGS.DUPLICANTS.ROLES.${s.key}.DESCRIPTION`)||'',groupLabel:groupLabels[s.group]||s.group})),
    interests:Object.entries(groupLabels).filter(([id])=>id!=='BionicSkills').map(([id,label])=>({id,hash:hashString(id),label,dlc:id==='SwimmingSkills'?'DLC5_ID':id==='Rocketry'?'EXPANSION1_ID':null})),
  };
}
export function availableSkills(save, model, catalog) {
  const expansion=save.header.gameInfo.dlcIds?.includes('EXPANSION1_ID');
  return catalog.skills.filter(s=>s.model===model && !s.deprecated && (!s.baseOnly || !expansion) && (!s.dlc || save.header.gameInfo.dlcIds?.includes(s.dlc))).map(s=>({...s,requires:expansion && s.id==='ThermalSuits'?['Hauling1','RocketPiloting1']:s.requires}));
}
export function globalBehavior(save, name) {
  for(const group of save.gameObjects) for(const object of group.gameObjects) {
    if(group.name==='SaveGame') { const b=behavior(object,name); if(b)return b; }
  }
}
export function describeColony(save, strings = new Map()) {
  const research=globalBehavior(save,'Research')?.templateData;
  const immigration=globalBehavior(save,'Immigration')?.templateData;
  const graph=data.graphs.find(g=>g.expansion===Boolean(save.header.gameInfo.dlcIds?.includes('EXPANSION1_ID')))?.techs||{};
  const techs=(research?.saveData?.techs||[]).map(t=>({id:t.techId,label:strings.get(`STRINGS.RESEARCH.TECHS.${t.techId.toUpperCase()}.NAME`)||t.techId,description:strings.get(`STRINGS.RESEARCH.TECHS.${t.techId.toUpperCase()}.DESC`)||'',complete:t.complete,requires:graph[t.techId]?.requires||[],editable:Boolean(graph[t.techId]),progress:t.inventoryIDs.map((id,i)=>({id,value:t.inventoryValues[i]}))}));
  return {techs,activeResearchId:research?.saveData?.activeResearchId||'',targetResearchId:research?.saveData?.targetResearchId||'',printing:immigration?{remainingSeconds:immigration.timeBeforeSpawn,available:immigration.bImmigrantAvailable}:null};
}
export function applyColonyEdits(save, edits, strings) {
  if(edits===undefined)return save;
  if(!edits || typeof edits!=='object' || Array.isArray(edits))throw new Error('殖民地修改数据无效');
  const before=describeColony(save,strings);
  if(isDeepStrictEqual(edits,before))return save;
  const result={...save,gameObjects:save.gameObjects.map(g=>({...g,gameObjects:g.gameObjects.map(o=>g.name==='SaveGame'?{...o,behaviors:o.behaviors.map(b=>['Research','Immigration'].includes(b.name)?structuredClone(b):b)}:o)}))};
  if(edits.techs!==undefined) {
    if(!Array.isArray(edits.techs)||edits.techs.length!==before.techs.length||edits.techs.some((t,i)=>t?.id!==before.techs[i].id||typeof t.complete!=='boolean'))throw new Error('科技列表无效');
    const previous=before.techs.filter(t=>t.complete).map(t=>t.id);
    const desired=edits.techs.filter(t=>t.complete).map(t=>t.id);
    const specs=before.techs.filter(t=>t.editable);
    const completed=normalizeSelection(desired,previous,specs);
    const research=globalBehavior(result,'Research');
    if(!research && desired.length)throw new Error('存档缺少研究数据');
    if(research && before.techs.some(t => t.complete !== completed.includes(t.id))) {
      for(const tech of research.templateData.saveData.techs) {
        const complete=completed.includes(tech.techId);
        if(complete!==tech.complete) {tech.complete=complete;tech.inventoryValues=tech.inventoryValues.map(()=>0);}
      }
      const rd=research.templateData.saveData;
      if(completed.includes(rd.targetResearchId)) {rd.targetResearchId='';rd.activeResearchId='';}
      else if(completed.includes(rd.activeResearchId))rd.activeResearchId='';
    }
  }
  if(edits.printing!==undefined && !isDeepStrictEqual(edits.printing,before.printing)) {
    const immigration=globalBehavior(result,'Immigration');
    if(!immigration)throw new Error('存档缺少打印舱等待数据');
    const value=edits.printing?.remainingSeconds;
    if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>600000)throw new Error('打印舱等待时间应为 0 至 600,000 秒');
    immigration.templateData.timeBeforeSpawn=Math.fround(value);
    immigration.templateData.bImmigrantAvailable=value===0;
  }
  return result;
}
