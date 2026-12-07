// Read-only extraction from the local game's generated GraphML resources.
// Skills are extracted from a System.Reflection.Metadata IL listing, never
// by running the game database or loading game assemblies into the app.
import { readFileSync, writeFileSync } from 'node:fs';
const metadata = readFileSync(process.argv[2], 'utf8');
const resources = readFileSync(process.argv[3], 'utf8');
const skillsSection = metadata.split(/TYPE Skills\r?\n/)[1].split('TYPE SKILLS')[0];
const skills = [];
for (const part of skillsSection.split(/stfld Skills\.[^\r\n]+/).slice(0,-1)) {
 const block = part.slice(part.search(/ldstr \w+\r?\n[^\r\n]*ldsfld DUPLICANTS/));
 const id = block.match(/ldstr (\w+)/)?.[1];
 if (!id) continue;
 skills.push({id,key:block.match(/ldsfld DUPLICANTS\+ROLES\+(\w+)\.NAME/)?.[1],group:block.match(/ldfld SkillGroups\.(\w+)/)?.[1],requires:[...new Set([...block.matchAll(/ldfld Skills\.(\w+)/g)].map(m=>m[1]))],model:id.startsWith('Bionics')?'BionicMinion':'Minion',dlc:block.includes('ldsfld EXPANSION1')?'EXPANSION1_ID':block.includes('ldstr DLC5_ID')?'DLC5_ID':null});
}
// Conditional/deprecated definitions in the constructor have shared IDs.
const corrected = new Map(skills.map(s=>[s.id,s]));
for(const [id,requires] of Object.entries({Researching3:['Researching2'],Astronomy:['Researching1'],Swimming2:['Swimming'],ThermalSuits:['Hauling1']})) corrected.get(id).requires=requires;
corrected.get('Farming1').dlc=null;
corrected.get('Researching4').deprecated=true;
corrected.get('Researching3').baseOnly=true;
for(const skill of corrected.values())if(skill.model==='BionicMinion')skill.dlc='DLC3_ID';
corrected.get('Astronauting1').baseOnly=true;
corrected.get('Astronauting2').baseOnly=true;
const graphs = [];
for (const match of resources.matchAll(/<graphml[\s\S]*?<\/graphml>/g)) {
 const nodes = new Map();
 for(const node of match[0].matchAll(/<node id="([^"]+)"[\s\S]*?<\/node>/g)) {
  const label=node[0].match(/<NodeLabel\b[^>]*>([^<]+)/)?.[1];
  if(label) nodes.set(node[1],label);
 }
 const techs = Object.fromEntries([...nodes.values()].filter(id=>!id.startsWith('_')).map(id=>[id,{requires:[]}]));
 for(const edge of match[0].matchAll(/<edge\b[^>]*source="([^"]+)"[^>]*target="([^"]+)"/g)) {
  const from=nodes.get(edge[1]),to=nodes.get(edge[2]);
  if(techs[from] && techs[to]) techs[to].requires.push(from);
 }
 graphs.push({expansion:resources.slice(match.index-100,match.index).includes('Expansion1'),techs});
}
writeFileSync(new URL('../src/progression-data.json',import.meta.url),JSON.stringify({source:'ONI build 740622, Skills constructor and generated TechTree GraphML',skills:[...corrected.values()],graphs},null,2)+'\n');
console.log('Extracted',corrected.size,'skills and',graphs.map(g=>Object.keys(g.techs).length),'technology nodes');
