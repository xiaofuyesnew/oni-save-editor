import { normalizeSelection } from './progression-rules.js';
export function createColonyEditor({esc,fmt,changed,toast}) {
 const $=s=>document.querySelector(s);
 let original=null,current=null;
 const label=id=>current?.techs.find(t=>t.id===id)?.label||id;
 const printingChanged=()=>current?.printing?.remainingSeconds!==original?.printing?.remainingSeconds || current?.printing?.available!==original?.printing?.available;
 function syncResearch() {
  let changed=false;
  for(const tech of current.techs) {
   const before=original.techs.find(t=>t.id===tech.id);
   const updated=tech.complete!==before.complete;
   changed ||= updated;
   tech.progress=before.progress.map(p=>({...p,value:updated?0:p.value}));
  }
  current.targetResearchId=original.targetResearchId;
  current.activeResearchId=original.activeResearchId;
  if(changed) {
   const complete=id=>current.techs.some(t=>t.id===id&&t.complete);
   if(complete(current.targetResearchId)){current.targetResearchId='';current.activeResearchId='';}
   else if(complete(current.activeResearchId))current.activeResearchId='';
  }
 }
 function rows() {
  if(!current)return [];
  const rows=[];
  for(const t of current.techs) {
   const before=original.techs.find(b=>b.id===t.id);
   if(t.complete!==before.complete)rows.push({label:t.label,before:before.complete?'已完成':'未完成',after:t.complete?'已完成':'未完成'});
   if(t.progress.some((p,i)=>p.value!==before.progress[i].value))rows.push({label:`${t.label}研究进度`,before:before.progress.map(p=>`${p.id} ${fmt(p.value)}`).join('，'),after:t.progress.map(p=>`${p.id} ${fmt(p.value)}`).join('，')});
  }
  for(const [key,title] of [['targetResearchId','研究目标'],['activeResearchId','当前研究']])if(current[key]!==original[key])rows.push({label:title,before:label(original[key])||'无',after:label(current[key])||'无'});
  if(current.printing?.remainingSeconds!==original.printing?.remainingSeconds)rows.push({label:'打印舱等待时间（秒）',before:original.printing.remainingSeconds,after:current.printing.remainingSeconds});
  if(current.printing?.available!==original.printing?.available)rows.push({label:'打印舱可打印状态',before:original.printing.available?'可打印':'等待中',after:current.printing.available?'可打印':'等待中'});
  return rows;
 }
 function renderResearch() {
  if(!current)return;
  const q=$('#research-search').value.trim().toLowerCase();
  const filter=$('#research-filter').value;
  const list=current.techs.filter(t=>(`${t.label} ${t.id}`.toLowerCase().includes(q))&&(filter==='all'||t.complete===(filter==='complete')));
  $('#research-count').textContent=`${current.techs.filter(t=>t.complete).length} / ${current.techs.length}`;
  $('#research-target').textContent=current.targetResearchId?`当前目标：${label(current.targetResearchId)}`:'未选择研究目标';
  $('#research-list').innerHTML=list.map(t=>{
   const before=original.techs.find(b=>b.id===t.id);
   return `<label class="research-card${t.complete!==before.complete?' modified':''}"><input type="checkbox" data-tech="${esc(t.id)}" ${t.complete?'checked':''} ${t.editable?'':'disabled'}><span><strong>${esc(t.label)}</strong><small>${esc(t.id)}${t.editable?'':' · 暂不支持编辑'}</small><p>${esc(t.description)}</p>${t.requires.length?`<small>前置：${esc(t.requires.map(label).join('、'))}</small>`:''}${!t.complete&&t.progress.some(p=>p.value>0)?`<small>已投入：${esc(t.progress.filter(p=>p.value>0).map(p=>`${p.id} ${fmt(p.value)}`).join('，'))}</small>`:''}</span><span class="meta-chip">${t.complete?'已完成':'未完成'}</span></label>`;
  }).join('')||'<div class="empty-state">没有符合条件的科技。</div>';
 }
 function setSelection(desired) {
  try {
   const previous=current.techs.filter(t=>t.complete).map(t=>t.id);
   const completed=normalizeSelection(desired,previous,current.techs.filter(t=>t.editable));
   for(const tech of current.techs)tech.complete=completed.includes(tech.id);
   syncResearch();
   renderResearch();changed();
  }catch(error){toast(error.message,true);renderResearch();}
 }
 $('#research-list').addEventListener('change',event=>{
  const input=event.target;if(!input.dataset.tech)return;
  const desired=current.techs.filter(t=>t.complete).map(t=>t.id).filter(id=>id!==input.dataset.tech);
  if(input.checked)desired.push(input.dataset.tech);
  setSelection(desired);
 });
 $('#research-search').addEventListener('input',renderResearch);
 $('#research-filter').addEventListener('change',renderResearch);
 $('#research-complete-all').addEventListener('click',()=>setSelection(current.techs.filter(t=>t.editable||t.complete).map(t=>t.id)));
 $('#research-reset').addEventListener('click',()=>{current.techs=structuredClone(original.techs);syncResearch();renderResearch();changed();});
 function renderPrinting() {
  const printing=current?.printing;
  $('#printing-seconds').disabled=!printing;
  $('#printing-now').disabled=!printing;
  $('#printing-reset').disabled=!printing;
  $('#printing-seconds').value=printing?.remainingSeconds??'';
  updatePrintingText();
 }
 function updatePrintingText() {
  const seconds=current?.printing?.remainingSeconds;
  $('#printing-status').textContent=seconds===undefined?'存档缺少打印舱等待数据':!Number.isFinite(seconds)?'请输入有效等待时间':current.printing.available?'可立即打印':seconds<=0?'等待游戏更新打印舱状态，可点击“立即可打印”':`约 ${fmt(seconds/600)} 周期（${fmt(seconds)} 秒）后可打印`;
 }
 $('#printing-seconds').addEventListener('input',event=>{
  if(!current?.printing)return;
  current.printing.remainingSeconds=event.target.value===''?NaN:Number(event.target.value);
  current.printing.available=current.printing.remainingSeconds===0;
  updatePrintingText();changed();
 });
 $('#printing-now').addEventListener('click',()=>{current.printing={remainingSeconds:0,available:true};renderPrinting();changed();});
 $('#printing-reset').addEventListener('click',()=>{current.printing=structuredClone(original.printing);renderPrinting();changed();});
 return {
  load(data){original=structuredClone(data.colony);current=structuredClone(original);$('#research-search').value='';$('#research-filter').value='all';$('#research-complete-all').disabled=!current?.techs.length;$('#research-reset').disabled=!current?.techs.length;renderResearch();renderPrinting();},
  payload(){return current?structuredClone(current):undefined;},
  count(){return rows().length;},
  invalid(){const value=current?.printing?.remainingSeconds;return printingChanged()&&value!==undefined&&(!Number.isFinite(value)||value<0||value>600000);},
  preview(){return rows().length?[{name:'科技与打印舱',rows:rows()}]:[];},
 };
}
