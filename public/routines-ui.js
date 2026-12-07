export function personalRows(dupe,before,data) {
 const rows=[];
 for(let i=0;i<(dupe.priorities?.length||0);i++) {
  const p=dupe.priorities[i],old=before.priorities[i];
  if(p.priority!==old.priority)rows.push({label:`${data.choreTypes.find(t=>t.hash===p.hash)?.label||p.hash}优先级`,before:data.priorityLevels[old.priority]??old.priority,after:data.priorityLevels[p.priority]??p.priority});
 }
 const label=id=>data.foodTypes.find(t=>t.id===id)?.label||id;
  if(JSON.stringify(dupe.forbiddenFoods)!==JSON.stringify(before.forbiddenFoods))rows.push({label:'禁止食物',before:(before.forbiddenFoods||[]).map(label).join('、')||'无',after:(dupe.forbiddenFoods||[]).map(label).join('、')||'无'});
 return rows;
}
export function renderPersonal(dupe,before,data,esc) {
 const priorities=dupe.priorities;
 return `<div class="section-heading"><div><h4>个人工作优先级</h4><p>禁止（0）至最高（5）；标准为 3。技能与特质限制仍适用。</p></div><button class="button secondary small" data-action="priority-standard" ${priorities?'':'disabled'}>全部设为标准</button></div>
 <div class="priority-grid">${(priorities||[]).map((p,i)=>{
  const spec=data.choreTypes.find(t=>t.hash===p.hash);
  return `<label class="priority-option${p.priority!==before.priorities[i].priority?' modified':''}"><span>${esc(spec?.label||`保留类别 ${p.hash}`)}</span><select class="field-input" data-priority="${i}" aria-label="${esc(spec?.label||p.hash)}工作优先级" ${spec?'':'disabled'}>${!data.priorityLevels[p.priority]?`<option value="${p.priority}">原值 ${esc(p.priority)}</option>`:''}${data.priorityLevels.map((label,value)=>`<option value="${value}" ${p.priority===value?'selected':''}>${esc(label)}（${value}）</option>`).join('')}</select></label>`;
 }).join('')||'<p class="subtle">此复制人没有可编辑的工作优先级。</p>'}</div>
 <div class="section-heading"><div><h4>食物限制</h4><p>勾选表示允许食用，取消表示禁止。不会改变食物库存。</p></div></div>
 ${dupe.model!=='Minion'?'<p class="subtle">仿生复制人使用电池与润滑油，本批保留其消耗品限制。</p>':!dupe.forbiddenFoods?'<p class="subtle">此复制人没有可编辑的食物限制。</p>':`<div class="inline-actions"><button class="button secondary small" data-action="food-allow">允许全部所列食物</button><button class="button secondary small" data-action="food-forbid">禁止全部所列食物</button><button class="button quiet small" data-action="food-reset">恢复食物限制</button></div><div class="food-grid">${data.foodTypes.map(t=>`<label class="food-option${dupe.forbiddenFoods.includes(t.id)!==before.forbiddenFoods.includes(t.id)?' modified':''}"><input type="checkbox" data-food="${esc(t.id)}" ${dupe.forbiddenFoods.includes(t.id)?'':'checked'}><span>${esc(t.label)}<small>${esc(t.id)}</small></span></label>`).join('')}</div><p class="attribute-note">列表包含常见食物及本存档已有食物；未知食物和其他消耗品的原有限制保留。</p>`}`;
}

export function createScheduleEditor({esc,changed,getDuplicants}) {
 const $=selector=>document.querySelector(selector);
 let original={schedules:[],assignments:[]},current=structuredClone(original),groups=[];
 const groupLabel=id=>groups.find(g=>g.id===id)?.label||id;
 function rows() {
  const result=[];
  current.schedules.forEach((s,i)=>{
   const before=original.schedules[i];
   if(s.name!==before.name)result.push({label:`作息表 ${i+1} 名称`,before:before.name,after:s.name});
   if(s.alarmActivated!==before.alarmActivated)result.push({label:`${s.name}提示音`,before:before.alarmActivated?'开启':'关闭',after:s.alarmActivated?'开启':'关闭'});
   s.blocks.forEach((id,h)=>{if(id!==before.blocks[h])result.push({label:`${s.name} · ${s.blocks.length>24?`第 ${Math.floor(h/24)+1} 天 `:''}${h%24+1} 段`,before:groupLabel(before.blocks[h]),after:groupLabel(id)});});
  });
  current.assignments.forEach((a,i)=>{
   const before=original.assignments[i];if(a.scheduleId===before.scheduleId)return;
   const name=getDuplicants().find(d=>d.id===a.duplicantId)?.name||a.duplicantId;
   result.push({label:`${name}作息分配`,before:original.schedules.find(s=>s.id===before.scheduleId)?.name||'未唯一分配',after:current.schedules.find(s=>s.id===a.scheduleId)?.name||'—'});
  });
  return result;
 }
 function renderAssignments() {
  $('#schedule-assignments').innerHTML=current.assignments.map(a=>{
   const dupe=getDuplicants().find(d=>d.id===a.duplicantId);
   return `<label class="schedule-assignment"><span>${esc(dupe?.name||a.duplicantId)}<small>${dupe?.model==='BionicMinion'?'仿生复制人':'普通复制人'}</small></span><select class="field-input" data-schedule-member="${esc(a.duplicantId)}" aria-label="${esc(dupe?.name||a.duplicantId)}作息表">${a.scheduleId===null?'<option value="" selected disabled>未唯一分配，沿用原状</option>':''}${current.schedules.map(s=>`<option value="${s.id}" ${s.id===a.scheduleId?'selected':''} ${s.editable?'':'disabled'}>${esc(s.name)} · ${s.blocks.length/24} 天</option>`).join('')}</select></label>`;
  }).join('')||'<p class="subtle">载入存档后可分配成员。</p>';
 }
 function renderDetail() {
  const s=current.schedules.find(s=>s.id===$('#schedule-select').value);
  $('#schedule-detail').innerHTML=s?`<div class="schedule-settings"><label class="name-field"><span class="field-label">作息表名称</span><input id="schedule-name" class="field-input" value="${esc(s.name)}" maxlength="60" ${s.editable?'':'disabled'}></label><label class="schedule-alarm"><input id="schedule-alarm" type="checkbox" ${s.alarmActivated?'checked':''} ${s.editable?'':'disabled'}>开启作息提示音</label></div><p class="attribute-note">${s.blocks.length===72?'三周期作息表，按每天 24 段编辑。':'每天 24 段，每段约 25 游戏秒。'}${s.editable?'':'此长度暂不支持编辑。'}</p><div class="schedule-days">${Array.from({length:Math.ceil(s.blocks.length/24)},(_,day)=>`<section><h4>第 ${day+1} 天</h4><div class="schedule-blocks">${s.blocks.slice(day*24,day*24+24).map((id,h)=>`<label class="schedule-block" data-group="${esc(id)}"><span>第 ${h+1} 段</span><select class="field-input" data-schedule-block="${day*24+h}" aria-label="第 ${day+1} 天第 ${h+1} 段" ${s.editable?'':'disabled'}>${groups.some(g=>g.id===id)?'':`<option value="${esc(id)}" selected>${esc(id)}（保留）</option>`}${groups.map(g=>`<option value="${g.id}" ${g.id===id?'selected':''}>${esc(g.label)}</option>`).join('')}</select></label>`).join('')}</div></section>`).join('')}</div>`:'<p class="subtle">存档中没有可编辑的作息表。</p>';
 }
 function render() {
  const selected=$('#schedule-select').value;
  $('#schedule-select').innerHTML=current.schedules.map(s=>`<option value="${s.id}">${esc(s.name)} · ${s.blocks.length/24} 天</option>`).join('');
  if(current.schedules.some(s=>s.id===selected))$('#schedule-select').value=selected;
  $('#schedule-select').disabled=!current.schedules.length;
  $('#schedule-reset').disabled=!current.schedules.length;
  renderDetail();renderAssignments();
 }
 $('#schedule-select').addEventListener('change',renderDetail);
 $('#schedule-detail').addEventListener('input',event=>{
  if(event.target.id!=='schedule-name')return;
  current.schedules.find(s=>s.id===$('#schedule-select').value).name=event.target.value;
  changed();renderAssignments();
 });
 $('#schedule-detail').addEventListener('change',event=>{
  const s=current.schedules.find(s=>s.id===$('#schedule-select').value);
  if(event.target.dataset.scheduleBlock!==undefined){s.blocks[Number(event.target.dataset.scheduleBlock)]=event.target.value;event.target.closest('.schedule-block').dataset.group=event.target.value;}
  else if(event.target.id==='schedule-alarm')s.alarmActivated=event.target.checked;
  else return;
  changed();
 });
 $('#schedule-assignments').addEventListener('change',event=>{
  const id=event.target.dataset.scheduleMember;if(!id)return;
  current.assignments.find(a=>a.duplicantId===id).scheduleId=event.target.value;changed();
 });
 $('#schedule-reset').addEventListener('click',()=>{current=structuredClone(original);render();changed();});
 return {
  load(data){groups=data.routines.scheduleGroups;original={schedules:structuredClone(data.routines.schedules),assignments:structuredClone(data.routines.assignments)};current=structuredClone(original);render();},
  refresh(){render();},
  payload(){return structuredClone(current);},
  count(){return rows().length;},
  invalid(){return current.schedules.some((s,i)=>s.name!==original.schedules[i].name&&(!s.name.trim()||s.name.length>60||/[\x00-\x1f<>]/.test(s.name)));},
  preview(){return rows().length?[{name:'作息表',rows:rows()}]:[];},
 };
}
