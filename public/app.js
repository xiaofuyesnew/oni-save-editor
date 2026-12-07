import { createGeyserEditor } from './geysers-ui.js';
import { createColonyEditor } from './colony-ui.js';
import { createScheduleEditor, renderPersonal, personalRows } from './routines-ui.js';
import { normalizeSelection, skillPoints, experienceForPoints } from './progression-rules.js';
import { preserveOrder } from './edit-values.js';
const $ = selector => document.querySelector(selector);
const state = { catalog: { traits: [] }, saves: [], folders: [], roots: [], data: null, originals: [], duplicants: [], selected: null, tab: 'attributes', busy: false, lastExport: null, deleteTarget: null, deleting: false, savesRefreshing: false };
const paths = {
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  planet: '<circle cx="12" cy="12" r="7"/><path d="M5.4 9.6C2.6 12.2 1.2 15 2.2 16.4c1.4 2.1 6.9.9 12.4-2.7s8.8-8.2 7.4-10.3c-1-1.5-4.1-1.3-7.9.3"/><path d="m9 7 3 2-1 3m4 3 1 2"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  shield: '<path d="m12 3 8 4v5c0 5-8 9-8 9s-8-4-8-9V7l8-4Z"/><path d="m8 12 3 3 5-6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 6a8 8 0 0 1 13.5 3M4.4 15A8 8 0 0 0 18 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/>',
  tool: '<path d="m4 20 8-8M14 3l6 6m-9-3 7 7M3 21l2-5 3 3-5 2Z"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  book: '<path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1m0-15c3-2 6-2 9-1v15c-3-1-6-1-9 1V5Z"/>',
};
const icon = (name, cls = '') => `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.star}</svg>`;
document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = value => typeof value === 'number' ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value) : String(value ?? '—');
const geyserEditor = createGeyserEditor({ esc, fmt, changed: updateSummary, toast });
const colonyEditor = createColonyEditor({ esc, fmt, changed: updateSummary, toast });
const scheduleEditor = createScheduleEditor({esc,changed:updateSummary,getDuplicants:()=>state.duplicants.filter(d=>!d.templateId)});
const duplicantPayload=()=>({duplicants:state.duplicants.filter(d=>!d.templateId),duplicantAdditions:state.duplicants.filter(d=>d.templateId).map(({defaults,...d})=>d)});
const exportKey = () => JSON.stringify({ ...duplicantPayload(), colony:colonyEditor.payload(), geysers: geyserEditor.payload(),routines:scheduleEditor.payload() });
const traitInfo = id => state.catalog.traits.find(t => t.id === id) || { id, label: id, description: '', category: '特质', ...state.catalog.traitTranslations?.[id.toUpperCase()] };
const selected = () => state.duplicants.find(d => d.id === state.selected);
const original = id => state.originals.find(d => d.id === id) || state.duplicants.find(d=>d.id===id)?.defaults;
const modelLabel = model => model === 'Minion' ? '普通复制人' : /Bionic/i.test(model) ? '仿生复制人' : esc(model);
const pendingExport = () => (state.duplicants.some(d => differences(d).length) || geyserEditor.count() > 0 || colonyEditor.count()>0 || scheduleEditor.count()>0) && state.lastExport !== exportKey();
const signed = value => `${value > 0 ? '+' : ''}${fmt(value)}`;
const attributeGuide = id => state.catalog.attributeGuides?.[id] || { description: '游戏或模组提供的属性。', effects: [], note: '目前没有已核实的每级增益说明，请参考游戏内效果。' };
const effectText = (effects, level) => effects.map(e => `${e.label} ${signed(Math.round(e.perLevel * level * 100) / 100)}${e.unit}`).join('；');
function attributeCard(a, index, before) {
  const guide = attributeGuide(a.id);
  const fieldId = `attribute-level-${index}`;
  return `<div class="attribute-field${a.level !== before.level ? ' modified' : ''}"><div class="attribute-top"><label class="attr-name" for="${fieldId}">${icon(['Digging', 'Construction', 'Machinery'].includes(a.id) ? 'tool' : ['Learning', 'SpaceNavigation'].includes(a.id) ? 'book' : a.id === 'Caring' ? 'heart' : 'star')}${esc(a.label)}</label><span class="number-stepper"><button type="button" data-step="-1" data-index="${index}" aria-label="减少${esc(a.label)}">−</button><input id="${fieldId}" type="number" data-field="level" data-index="${index}" value="${a.level}" min="-100" max="100" step="1" aria-label="${esc(a.label)}等级" aria-describedby="attribute-guide-${index}"><button type="button" data-step="1" data-index="${index}" aria-label="增加${esc(a.label)}">+</button></span></div><div class="attribute-guide" id="attribute-guide-${index}"><p class="attribute-description">${esc(guide.description)}</p>${guide.effects.length ? `<p class="attribute-per-level"><strong>每 +1 级</strong>${esc(effectText(guide.effects, 1))}</p><p class="attribute-current" data-current-gain="${index}" aria-live="polite">${esc(currentAttributeGain(a))}</p>` : '<p class="attribute-per-level attribute-retained">无独立的每级增益</p>'}${guide.note ? `<p class="attribute-note">${esc(guide.note)}</p>` : ''}</div></div>`;
}
function currentAttributeGain(a) {
  return Number.isFinite(a.level) ? `${fmt(a.level)} 级基础加成：${effectText(attributeGuide(a.id).effects, a.level)}` : '输入有效等级后显示基础加成';
}
function traitSelectionPreview(id) {
  if (!id) return '<p class="trait-preview-placeholder">选择特质后，这里会显示具体效果和说明。</p>';
  const t = traitInfo(id);
  return `<div class="trait-preview-heading"><strong>${esc(t.label)}</strong><span>${esc(t.category)}</span></div><p class="trait-effect">${esc(t.effect || '此特质的具体效果请参照游戏内说明。')}</p>${t.description ? `<p class="trait-description">${esc(t.description)}</p>` : ''}`;
}
function renderAttributesTab(dupe, before) {
  return `<label class="name-field"><span class="field-label">复制人姓名</span><input class="field-input" id="name-input" data-field="name" value="${esc(dupe.name)}" maxlength="40" aria-label="复制人姓名"></label>
    <div class="section-heading"><div><h4>基础属性</h4><p>查看属性用途、每级增益和当前等级的基础加成。</p></div><button class="button secondary small" data-action="level20">全部设为 20</button></div>
    <div class="attribute-grid">${dupe.attributes.map((a, i) => attributeCard(a, i, before.attributes[i])).join('')}</div>
    <div class="info-note">${icon('info')}<span>增益相对 0 级计算，按等级线性相加；速度 +100% 表示 2 倍基础速度。<br>实际效果还会叠加特质、技能、装备和状态，负值及概率受游戏规则限制。<br>可设置 −100 至 100 的整数；常规满级为 20。</span></div>
    <details class="advanced"><summary>进阶：各属性累积经验</summary><p class="attribute-experience-note">等级决定当前能力，属性经验用于后续升级。增加经验不会自动学习职业技能；需要立即改变能力时，请修改对应等级。</p><div class="xp-grid">${dupe.attributes.map((a, i) => `<label>${esc(a.label)}<input class="field-input" type="number" min="0" max="1000000000" step="any" data-field="experience" data-index="${i}" value="${a.experience}" aria-label="${esc(a.label)}累积经验"></label>`).join('')}</div></details>`;
}
function renderTraitsTab(dupe) {
  return `<div class="section-heading"><div><h4>特质与反应</h4><p>先查看具体效果，再为复制人添加特质。</p></div><span class="subtle">${dupe.traits.length} 项</span></div>
    <div class="traits-list">${dupe.traits.map(id => {
      const t = traitInfo(id);
      return `<div class="trait-item"><span class="trait-icon">${icon('star')}</span><div class="trait-text"><strong>${esc(t.label)}</strong><small>${esc(t.category)}</small>${t.effect ? `<p class="trait-effect">${esc(t.effect)}</p>` : ''}${t.description ? `<p class="trait-description">${esc(t.description)}</p>` : t.effect ? '' : '<p>暂无此特质的效果说明，请参考游戏内说明。</p>'}</div><button class="icon-button" data-remove-trait="${esc(id)}" aria-label="移除${esc(t.label)}">${icon('close')}</button></div>`;
    }).join('') || '<div class="empty-state">暂无特质，可以从下方添加。</div>'}</div>
    <div class="add-trait"><select id="trait-select" class="field-input" aria-label="选择新增特质" aria-describedby="trait-selection-preview"><option value="">选择一个特质…</option>${state.catalog.traits.filter(t => !dupe.traits.includes(t.id)).map(t => `<option value="${esc(t.id)}">${esc(t.label)} · ${esc(t.category)}${t.effect ? ` · ${esc(t.effect)}` : ''}</option>`).join('')}</select><button id="add-trait-button" class="button secondary" data-action="add-trait" disabled>添加特质</button></div>
    <div id="trait-selection-preview" class="trait-selection-preview" role="status" aria-live="polite">${traitSelectionPreview('')}</div>
    <div class="info-note">${icon('info')}<span>保留一种压力反应和一种喜悦反应，避免添加相互冲突的特质。<br>特质的属性增益会叠加到基础等级上，不会改写上方的基础属性数值。</span></div>`;
}
let toastTimer;
function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').className = `toast${error ? ' error' : ''}`;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => $('#toast').hidden = true, error ? 7000 : 4000);
}
function setBusy(busy, text = '正在解析存档…') {
  state.busy = busy;
  $('#loading').hidden = !busy;
  $('#loading-text').textContent = text;
  updateSummary();
}
async function api(path, options = {}) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `请求失败 (${response.status})`);
  }
  return response;
}
const jsonPost = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function avatar(index, cls = '') {
  const colors = ['#e3b080', '#a9bcab', '#ceb2bf', '#b5bcd2', '#ddc380'];
  const fill = colors[index % colors.length];
  const hair = index % 3 === 0 ? 'M15 28Q10 15 19 12Q23 2 32 12Q42 7 44 21L40 29L35 19Q25 25 15 28Z' : index % 3 === 1 ? 'M14 29L13 16L21 14L21 8L29 13L34 8L35 15L43 18L40 29L34 21L20 23Z' : 'M14 29Q10 15 20 12Q32 2 42 18L43 29L35 22L16 25Z';
  return `<svg class="avatar ${cls}" viewBox="0 0 58 64" fill="none" aria-hidden="true"><path d="M6 63Q8 45 28 45Q50 45 53 63" fill="${fill}"/><path d="M23 46v7l6 5 7-5v-9" fill="#eabf8f" stroke="#565f4e" stroke-width="1.3"/><path d="M15 25Q12 37 20 45Q27 53 37 44Q45 36 42 25" fill="#f0ce9f" stroke="#565f4e" stroke-width="1.3"/><path d="${hair}" fill="#69715a" stroke="#565f4e" stroke-width="1.3"/><path d="M15 34Q9 30 10 36Q10 42 17 42" fill="#f0ce9f" stroke="#565f4e" stroke-width="1.3"/><path d="M41 34Q48 31 46 38Q45 42 40 41" fill="#f0ce9f" stroke="#565f4e" stroke-width="1.3"/><path d="M21 32h2M33 31h2" stroke="#565f4e" stroke-width="3" stroke-linecap="round"/><path d="M27 33v5h4m-7 4q5 3 9-1" stroke="#565f4e" stroke-width="1.3" stroke-linecap="round"/><path d="M16 53l6 8m18-8-5 8" stroke="#677259" stroke-width="1.3"/></svg>`;
}
function differences(dupe) {
  const before = original(dupe.id);
  if (!before) return [];
  const rows = dupe.templateId?[{label:'新增普通复制人',before:'无',after:`模板：${state.originals.find(d=>d.id===dupe.templateId)?.name||'—'}；同位置加入`}]:[];
  const compare = (label, a, b) => { if (a !== b) rows.push({ label, before: a, after: b }); };
  compare('姓名', before.name, dupe.name);
  dupe.attributes.forEach((a, i) => {
    compare(a.label, before.attributes[i].level, a.level);
    compare(`${a.label}经验`, before.attributes[i].experience, a.experience);
  });
  if (JSON.stringify(before.traits) !== JSON.stringify(dupe.traits)) rows.push({ label: '特质', before: before.traits.map(id => traitInfo(id).label).join('、') || '无', after: dupe.traits.map(id => traitInfo(id).label).join('、') || '无' });
  dupe.amounts.forEach((a, i) => compare(a.label, before.amounts[i].value, a.value));
  compare('技能总经验', before.totalExperience, dupe.totalExperience);
  const skillLabel=id=>state.catalog.skills?.find(s=>s.id===id)?.label||id;
  if(JSON.stringify(before.masteredSkills)!==JSON.stringify(dupe.masteredSkills))rows.push({label:'已掌握技能',before:before.masteredSkills.map(skillLabel).join('、')||'无',after:dupe.masteredSkills.map(skillLabel).join('、')||'无'});
  const interestsText=list=>list.map(i=>`${state.catalog.interests?.find(t=>t.hash===i.hash)?.label||i.hash} ${i.value}`).join('、')||'无';
  if(JSON.stringify(before.interests)!==JSON.stringify(dupe.interests))rows.push({label:'兴趣',before:interestsText(before.interests||[]),after:interestsText(dupe.interests||[])});
  if(state.data?.routines)rows.push(...personalRows(dupe,before,state.data.routines));
  return rows;
}
function hasInvalidChanges() {
  return state.duplicants.some(d => {
    const o = original(d.id);
    return ((d.templateId || d.name !== o.name) && (!d.name.trim() || d.name.length > 40 || /[\x00-\x1f<>]/.test(d.name)))
      || d.attributes.some((a, i) => (a.level !== o.attributes[i].level && (!Number.isInteger(a.level) || a.level < -100 || a.level > 100)) || (a.experience !== o.attributes[i].experience && (!Number.isFinite(a.experience) || a.experience < 0 || a.experience > 1e9)))
      || d.amounts.some((a, i) => a.value !== o.amounts[i].value && (!Number.isFinite(a.value) || a.value < a.min || a.value > a.max))
      || d.interests?.some(i=>!o.interests?.some(old=>old.hash===i.hash&&old.value===i.value)&&(!Number.isFinite(i.value)||i.value<0||i.value>10))
      || (d.totalExperience !== o.totalExperience && (!Number.isFinite(d.totalExperience) || d.totalExperience < 0 || d.totalExperience > 1e9));
  }) || geyserEditor.invalid() || colonyEditor.invalid() || scheduleEditor.invalid();
}
function updateSummary() {
  const changed = state.duplicants.filter(d => differences(d).length);
  const geyserCount = geyserEditor.count();
  const count = changed.reduce((n, d) => n + differences(d).length, 0) + geyserCount + colonyEditor.count() + scheduleEditor.count();
  const invalid = hasInvalidChanges();
  $('#changes-summary').textContent = invalid ? '请检查输入数值' : count ? `${count} 项修改待导出` : '尚未修改';
  $('#changes-description').textContent = invalid ? '请检查名称、数值与放置位置' : count ? [changed.length ? `${changed.length} 名复制人` : '', geyserCount ? '泉／火山新增或修改' : '',colonyEditor.count()?'科技／打印舱修改':'',scheduleEditor.count()?'作息修改':'', '可导出或备份后替换'].filter(Boolean).join(' · ') : state.data ? '可以放心调整，保存前查看修改预览' : '载入存档，开始编辑';
  $('#add-duplicant').disabled=!state.data || state.busy || !state.data.duplicantCreation?.some(c=>c.enabled) || state.duplicants.filter(d=>d.templateId).length>=20;
  for(const selector of ['#dupe-count','#roster-count','#nav-count'])$(selector).textContent=state.duplicants.length||'0';
  $('#export-button').disabled = !state.data || state.busy || invalid;
  $('#replace-button').disabled = !state.data?.path || !count || state.busy || invalid;
  $('#replace-button').title = state.data?.sourceDeleted ? '原存档已删除，请导出为新存档' : state.data?.path ? `写回 ${state.data.path}；原文件备份为 ${state.data.filename}.bak` : '请从「存档管理」载入文件后使用替换功能';
  $('#save-mode-note').textContent = state.data?.sourceDeleted ? '原存档已删除，页面内的编辑保留，可导出为新存档。' : state.data && !state.data.path ? '导入文件可导出新存档；替换原存档请先从「存档管理」载入。' : '可导出新文件，或将原存档备份为 .bak 后直接替换。';
  $('#preview-button').disabled = !count || state.busy;
  $('#change-dot').className = count ? 'edited-dot' : '';
}
function renderRoster() {
  const query = $('#dupe-search').value.trim().toLowerCase();
  const list = state.duplicants.filter(d => d.name.toLowerCase().includes(query));
  $('#roster').innerHTML = list.length ? list.map(d => {
    const best = [...d.attributes].sort((a, b) => b.level - a.level)[0];
    const subtitle = best && best.level > 0 ? `${esc(best.label)} ${fmt(best.level)} · 第 ${d.arrivalCycle} 周期加入` : `第 ${d.arrivalCycle} 周期加入`;
    return `<button class="dupe-card${d.id === state.selected ? ' selected' : ''}" data-dupe="${esc(d.id)}" aria-pressed="${d.id === state.selected}">${avatar(state.duplicants.indexOf(d))}<span><strong>${esc(d.name || '未命名')}${differences(d).length ? '<i class="edited-dot"></i>' : ''}</strong><small>${subtitle}</small></span>${icon('chevron', 'card-arrow')}</button>`;
  }).join('') : `<div class="empty-state">${state.data ? '没有找到符合条件的复制人' : '导入存档后，复制人将出现在这里。'}</div>`;
}
function renderDetail() {
  const dupe = selected();
  $('#detail').hidden = !dupe;
  $('#detail-empty').hidden = Boolean(dupe);
  if (!dupe) return;
  const tabs = [['attributes', '属性与经验'], ['traits', '特质'], ['status', '生理状态'], ['skills', '技能履历'], ['personal', '工作与饮食']];
  $('#detail').innerHTML = `<div class="detail-head">${avatar(state.duplicants.indexOf(dupe))}<div class="identity-main"><div class="identity-title"><h3 id="identity-name">${esc(dupe.name)}</h3><span class="model-badge">${modelLabel(dupe.model)}</span></div><div class="identity-sub"><span>第 ${dupe.arrivalCycle} 周期加入</span><span>编号 #${esc(dupe.instanceId)}</span></div></div><button class="button quiet" data-action="reset">${icon('refresh')}恢复原始值</button></div><div class="tabs" role="tablist" aria-label="数据类别">${tabs.map(([id, label]) => `<button class="tab${state.tab === id ? ' selected' : ''}" data-tab="${id}" role="tab" aria-selected="${state.tab === id}">${label}</button>`).join('')}</div><div class="tab-content" role="tabpanel">${renderTab(dupe)}</div>`;
  document.querySelectorAll('.status-bar span').forEach(el => el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.percent)))}%`);
  if(dupe.templateId){$('#detail [data-action="reset"]').textContent='恢复新增默认值';$('#detail .identity-sub').textContent='新增成员 · 导出后分配编号';$('#detail .detail-head').insertAdjacentHTML('beforeend','<button class="button quiet" data-action="remove-new">取消新增</button>');}
}
function renderTab(dupe) {
  const before = original(dupe.id);
  if(state.tab==='personal')return renderPersonal(dupe,before,state.data.routines,esc);
  if(state.tab==='skills')return renderSkillsTab(dupe);
  if (state.tab === 'attributes') return renderAttributesTab(dupe, before);
  if (state.tab === 'traits') return renderTraitsTab(dupe);
  if (state.tab === 'status') return `<div class="section-heading"><div><h4>生理状态</h4><p>让复制人以更好的状态迎接下一周期。</p></div><button class="button secondary small" data-action="restore-status">恢复良好状态</button></div><div class="status-grid">${dupe.amounts.map((a, i) => `<label class="status-field${a.value !== before.amounts[i].value ? ' modified' : ''}"><span class="status-label">${esc(a.label)}<small>${esc(a.unit)}</small></span><input class="field-input" type="number" min="${a.min}" max="${a.max}" step="any" data-field="amount" data-index="${i}" value="${a.value}" aria-label="${esc(a.label)}"><span class="status-bar"><span data-percent="${a.value / a.max * 100}"></span></span></label>`).join('') || '<div class="empty-state">此复制人没有支持编辑的生理数据。</div>'}</div><div class="info-note">${icon('info')}<span>这些值是存档时的即时状态，进入游戏后会随活动继续变化。<br>热量以 kcal 显示；压力、膀胱和毒素越低越好。</span></div>`;

}
function edited() {
  for (const dupe of state.duplicants) {
    const before = original(dupe.id);
    dupe.masteredSkills = preserveOrder(dupe.masteredSkills, before.masteredSkills);
    dupe.interests = preserveOrder(dupe.interests, before.interests, item => item.hash);
    dupe.forbiddenFoods = preserveOrder(dupe.forbiddenFoods, before.forbiddenFoods);
  }
  renderRoster();
  scheduleEditor.refresh();
  updateSummary();
}
function skillSpecs(dupe){return state.data?.skillsByModel?.[dupe.model]||[];}
function renderSkillsTab(dupe) {
 const specs=skillSpecs(dupe);
 const groups=[...new Set(specs.map(s=>s.group))];
 const free=skillPoints(dupe.totalExperience)-dupe.masteredSkills.length+(dupe.grantedSkills?.length||0);
 const unknown=dupe.masteredSkills.filter(id=>!specs.some(s=>s.id===id));
 return `<div class="section-heading"><div><h4>技能与兴趣</h4><p>选择技能会补齐前置项；取消会移除相关后续技能。</p></div><span class="meta-chip">${dupe.masteredSkills.length} 项技能 · ${fmt(free)} 可用点</span></div><div class="experience-block"><label for="skill-xp">技能总经验</label><input id="skill-xp" class="field-input" type="number" min="0" max="1000000000" step="any" data-field="totalExperience" value="${dupe.totalExperience??''}" ${dupe.totalExperience===null?'disabled':''}><p>学习技能时，经验不足会自动补到所需技能点。赠送技能保留，不占技能点。技能会增加士气需求。</p><button class="button secondary small" data-action="xp10000">设为 10,000</button></div><div class="skill-groups">${groups.map(group=>`<section class="skill-group"><h4>${esc(specs.find(s=>s.group===group).groupLabel)}</h4>${specs.filter(s=>s.group===group).map(s=>`<label class="skill-option"><input type="checkbox" data-skill="${esc(s.id)}" ${dupe.masteredSkills.includes(s.id)?'checked':''} ${dupe.grantedSkills?.includes(s.id)||dupe.totalExperience===null?'disabled':''}><span><strong>${esc(s.label)}${dupe.grantedSkills?.includes(s.id)?' · 赠送':''}</strong><small>${esc(s.description)}</small>${s.requires.length?`<small>前置：${esc(s.requires.map(id=>state.catalog.skills.find(t=>t.id===id)?.label||id).join('、'))}</small>`:''}</span></label>`).join('')}</section>`).join('')}</div>${unknown.length?`<p class="attribute-note">保留的旧版、未知或模组技能：${esc(unknown.join('、'))}</p>`:''}<div class="section-heading"><div><h4>兴趣</h4><p>强度 0–10；常见兴趣强度为 1。选择后可修改强度。</p></div></div>${dupe.model!=='Minion'?'<p class="subtle">仿生复制人沿用存档中的兴趣数据。</p>':`<div class="interest-grid">${(state.data?.interestTypes||[]).map(t=>{const i=dupe.interests.find(i=>i.hash===t.hash);return `<div class="interest-option"><label><input type="checkbox" data-interest="${t.hash}" ${i?'checked':''}>${esc(t.label)}</label><input class="field-input" type="number" data-field="interestValue" data-hash="${t.hash}" value="${i?.value??1}" min="0" max="10" step="any" aria-label="${esc(t.label)}兴趣强度" ${i?'':'disabled'}></div>`;}).join('')}</div>`}`;
}
$('#detail').addEventListener('input', event => {
  const el = event.target;
  const dupe = selected();
  if (!dupe || !el.dataset.field) return;
  const field = el.dataset.field;
  const index = Number(el.dataset.index);
  const value = el.value === '' ? NaN : Number(el.value);
  if (field === 'name') { dupe.name = el.value; $('#identity-name').textContent = el.value || '未命名'; }
  else if (field === 'level') { dupe.attributes[index].level = value; el.closest('.attribute-field').classList.toggle('modified', value !== original(dupe.id).attributes[index].level); const gain = el.closest('.attribute-field').querySelector('[data-current-gain]'); if (gain) gain.textContent = currentAttributeGain(dupe.attributes[index]); }
  else if (field === 'experience') dupe.attributes[index].experience = value;
  else if (field === 'amount') { dupe.amounts[index].value = value; el.closest('.status-field').classList.toggle('modified', value !== original(dupe.id).amounts[index].value); el.closest('.status-field').querySelector('.status-bar span').style.width = `${Math.max(0, Math.min(100, value / dupe.amounts[index].max * 100))}%`; }
  else if (field === 'totalExperience') dupe.totalExperience = value;
  else if(field==='interestValue')dupe.interests.find(i=>i.hash===Number(el.dataset.hash)).value=value;
  edited();
});
$('#detail').addEventListener('change', event => {
  const dupe=selected();
  if(event.target.dataset.priority!==undefined){dupe.priorities[Number(event.target.dataset.priority)].priority=Number(event.target.value);renderDetail();edited();return;}
  if(event.target.dataset.food){const id=event.target.dataset.food;dupe.forbiddenFoods=dupe.forbiddenFoods.filter(f=>f!==id);if(!event.target.checked)dupe.forbiddenFoods.push(id);renderDetail();edited();return;}
  if(event.target.dataset.skill){
    const input=event.target;
    try{
      const desired=dupe.masteredSkills.filter(id=>id!==input.dataset.skill);if(input.checked)desired.push(input.dataset.skill);
      dupe.masteredSkills=normalizeSelection(desired,dupe.masteredSkills,skillSpecs(dupe),dupe.grantedSkills.filter(id=>dupe.masteredSkills.includes(id)));
      const needed=dupe.masteredSkills.length-dupe.grantedSkills.length;
      if(skillPoints(dupe.totalExperience)<needed){dupe.totalExperience=experienceForPoints(needed);toast('已补充学习这些技能所需的经验');}
      renderDetail();edited();
    }catch(error){toast(error.message,true);renderDetail();}
    return;
  }
  if(event.target.dataset.interest){const hash=Number(event.target.dataset.interest);dupe.interests=dupe.interests.filter(i=>i.hash!==hash);if(event.target.checked)dupe.interests.push({hash,value:1});renderDetail();edited();return;}
  if (event.target.id !== 'trait-select') return;
  $('#trait-selection-preview').innerHTML = traitSelectionPreview(event.target.value);
  $('#add-trait-button').disabled = !event.target.value;
});
$('#detail').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const dupe = selected();
  if (button.dataset.tab) { state.tab = button.dataset.tab; renderDetail(); return; }
  if (button.dataset.step) { const attr = dupe.attributes[Number(button.dataset.index)]; attr.level = Math.max(-100, Math.min(100, (Number.isFinite(attr.level) ? attr.level : 0) + Number(button.dataset.step))); }
  if (button.dataset.removeTrait) dupe.traits = dupe.traits.filter(id => id !== button.dataset.removeTrait);
  if (button.dataset.action === 'reset') { state.duplicants[state.duplicants.indexOf(dupe)] = dupe.templateId?{...structuredClone(dupe.defaults),id:dupe.id,templateId:dupe.templateId,defaults:dupe.defaults}:structuredClone(original(dupe.id)); toast('已恢复此复制人的默认数据'); }
  if(button.dataset.action==='remove-new'){state.duplicants=state.duplicants.filter(d=>d.id!==dupe.id);state.selected=state.duplicants[0]?.id||null;renderDetail();edited();return;}
  if (button.dataset.action === 'level20') dupe.attributes.forEach(a => a.level = 20);
  if(button.dataset.action==='priority-standard')dupe.priorities.forEach(p=>{if(state.data.routines.choreTypes.some(t=>t.hash===p.hash))p.priority=3;});
  if(['food-allow','food-forbid'].includes(button.dataset.action)){
   const foods=state.data.routines.foodTypes.map(t=>t.id);dupe.forbiddenFoods=dupe.forbiddenFoods.filter(id=>!foods.includes(id));
   if(button.dataset.action==='food-forbid')dupe.forbiddenFoods.push(...foods);
  }
  if(button.dataset.action==='food-reset')dupe.forbiddenFoods=structuredClone(original(dupe.id).forbiddenFoods);
  if (button.dataset.action === 'xp10000') dupe.totalExperience = 10000;
  if (button.dataset.action === 'restore-status') dupe.amounts.forEach(a => { const values = { HitPoints: 100, Stress: 0, Stamina: 100, Breath: 100, Bladder: 0, Calories: 4000, ImmuneLevel: 100, Toxicity: 0, RadiationBalance: 0 }; if (a.id in values) a.value = values[a.id]; });
  if (button.dataset.action === 'add-trait') { const id = $('#trait-select').value; if (!id) return toast('请先选择一个特质'); if (!dupe.traits.includes(id)) dupe.traits.push(id); }
  renderDetail();
  edited();
});
$('#roster').addEventListener('click', event => { const button = event.target.closest('[data-dupe]'); if (!button) return; state.selected = button.dataset.dupe; renderRoster(); renderDetail(); });
$('#dupe-search').addEventListener('input', renderRoster);
$('#add-duplicant').addEventListener('click',()=>{
 const choices=state.data.duplicantCreation.filter(c=>c.enabled);
 $('#duplicant-template').innerHTML=choices.map(c=>`<option value="${esc(c.id)}">${esc(state.originals.find(d=>d.id===c.id).name)}</option>`).join('');
 if(choices.some(c=>c.id===state.selected))$('#duplicant-template').value=state.selected;
 $('#duplicant-new-name').value='';
 $('#duplicant-creation-note').textContent=`本次最多新增 20 名。${state.data.duplicantCreation.filter(c=>!c.enabled).length?'部分模板含不支持的数据，已排除。':''}`;
 $('#duplicant-dialog').showModal();
});
$('#duplicant-create').addEventListener('click',()=>{
 const name=$('#duplicant-new-name').value.trim();
 if(!name||name.length>40||/[\x00-\x1f<>]/.test(name))return toast('姓名应为 1 至 40 个字符，不能包含控制字符或尖括号',true);
 const templateId=$('#duplicant-template').value;
 const donor=state.duplicants.find(d=>d.id===templateId);
 if(!donor||state.duplicants.filter(d=>d.templateId).length>=20)return;
 const defaults=structuredClone(donor);
 defaults.name=name;defaults.instanceId=null;defaults.arrivalCycle=state.data.info.numberOfCycles;
 const values={HitPoints:100,Stress:0,Stamina:100,Breath:100,Bladder:0,Calories:4000,ImmuneLevel:100,Toxicity:0,RadiationBalance:0};
 defaults.amounts.forEach(a=>{if(a.id in values)a.value=values[a.id];});
 const id=`new:${crypto.randomUUID()}`;
 const added={...structuredClone(defaults),id,templateId,defaults};
 state.duplicants.push(added);state.selected=id;state.tab='attributes';$('#dupe-search').value='';
 $('#duplicant-dialog').close();renderDetail();edited();toast('新复制人已加入编辑列表，可继续修改各项数据');
});
function canReplace() { return !pendingExport() || confirm('当前修改尚未导出。切换存档会清除这些修改，是否继续？'); }
async function acceptSave(response, preserveSelection = false) {
  const previous = preserveSelection ? selected() : null;
  const previousTab = state.tab;
  const data = response instanceof Response ? await response.json() : response;
  state.data = data;
  state.lastExport = null;
  state.originals = structuredClone(data.duplicants);
  state.duplicants = structuredClone(data.duplicants);
  state.selected = (previous && data.duplicants.find(d => previous.instanceId !== null ? d.instanceId === previous.instanceId : d.name === previous.name && d.model === previous.model))?.id || data.duplicants[0]?.id || null;
  state.tab = preserveSelection ? previousTab : 'attributes';
  geyserEditor.load(data);
  colonyEditor.load(data);
  scheduleEditor.load(data);
  $('#dupe-search').value = '';
  $('#save-title').textContent = data.info.baseName || data.filename;
  $('#save-meta').innerHTML = `<span>${esc(data.filename)}</span><span>·</span><span>${fmt(data.size / 1024 / 1024)} MB</span><span class="meta-chip">${data.info.saveMajorVersion}.${data.info.saveMinorVersion}</span>${data.info.dlcIds?.includes('EXPANSION1_ID') ? '<span class="meta-chip">眼冒金星</span>' : ''}`;
  $('#cycle-count').textContent = data.info.numberOfCycles;
  $('#dupe-count').textContent = data.duplicants.length;
  $('#roster-count').textContent = data.duplicants.length;
  $('#nav-count').textContent = data.duplicants.length;
  $('#side-colony').textContent = data.info.baseName;
  $('#side-cycle').textContent = `第 ${data.info.numberOfCycles} 周期 · ${data.duplicants.length} 名复制人`;
  $('#file-status').textContent = `已载入 · ${data.world.width} × ${data.world.height}`;
  $('#save-dialog').close();
  renderRoster();
  renderDetail();
  updateSummary();
}
async function loadSave(id, initial = false) {
  if (state.busy || (!initial && !canReplace())) return;
  setBusy(true);
  let failed = false;
  try { await acceptSave(await jsonPost('/api/load', { id })); if (!initial) toast('存档已载入'); }
  catch (error) { failed = true; toast(error.message, true); if (!state.data) $('#save-title').textContent = '选择存档，开始编辑'; }
  finally { setBusy(false); }
  if (failed && !state.data) openSaves();
}
async function upload(file) {
  if (!file || state.busy || !canReplace()) return;
  if (!file.name.toLowerCase().endsWith('.sav')) return toast('请选择 .sav 存档文件', true);
  if (file.size > 128 * 1024 * 1024) return toast('文件不能超过 128 MB', true);
  setBusy(true);
  try { await acceptSave(await api('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) }, body: file })); toast('存档已导入'); }
  catch (error) { toast(error.message, true); }
  finally { setBusy(false); $('#file-input').value = ''; }
}
function renderSaves() {
  const query = $('#save-search').value.trim().toLowerCase();
  const matches = s => `${s.name} ${s.info.baseName} ${s.path}`.toLowerCase().includes(query);
  const fileRow = s => `<button class="save-entry" data-save="${esc(s.id)}"${state.busy ? ' disabled' : ''} title="载入 ${esc(s.path)}">${icon('planet')}<span class="save-entry-main"><strong>${esc(s.name)}</strong><small>${esc(s.info.baseName)} · ${esc(s.source)}${s.info.isAutoSave ? ' · 自动存档' : ''}${sameSavePath(s.path, state.data?.path) ? ' · 当前编辑' : ''}</small><small class="save-file-path">${esc(s.path)}</small></span><span class="save-entry-meta">第 ${s.info.numberOfCycles} 周期 · ${s.info.numberOfDuplicants} 名复制人<br>${new Date(s.modified).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${fmt(s.size / 1024 / 1024)} MB</span>${icon('chevron')}</button>`;
  const groups = state.folders.map(folder => {
    const all = state.saves.filter(s => s.folderId === folder.id);
    const list = `${folder.name} ${folder.path}`.toLowerCase().includes(query) ? all : all.filter(matches);
    if (!list.length && !`${folder.name} ${folder.path}`.toLowerCase().includes(query)) return '';
    return `<section class="save-folder" data-folder="${esc(folder.id)}"><div class="save-folder-head"><div><strong>${esc(folder.name)} · ${esc(folder.source)}</strong><p class="save-file-path">${esc(folder.path)}</p><small>${folder.saveCount ?? all.length} 个存档 · ${folder.backupCount ?? 0} 个备份 · ${folder.fileCount ?? '—'} 个文件${containsSavePath(folder.path, state.data?.path) ? ' · 当前编辑所在文件夹' : ''}</small></div><button class="button danger small" data-delete-folder="${esc(folder.id)}" aria-label="删除文件夹 ${esc(folder.name)}"${state.busy || state.savesRefreshing || !folder.revision ? ' disabled' : ''}>删除文件夹</button></div>${folder.error ? `<p class="save-management-error">${esc(folder.error)}</p>` : ''}${list.map(fileRow).join('') || '<p class="save-management-note">此文件夹没有可载入的存档，删除仍会移除其中的全部文件。</p>'}</section>`;
  });
  const loose = state.saves.filter(s => !state.folders.some(folder => folder.id === s.folderId) && matches(s));
  if (loose.length) groups.push(`<section class="save-folder"><div class="save-folder-head"><div><strong>公共目录中的存档</strong><p>这些文件可载入；公共存档根目录不提供删除。</p></div></div>${loose.map(fileRow).join('')}</section>`);
  $('#save-list').innerHTML = groups.join('') || `<div class="empty-state">${query ? '没有匹配的存档，请调整搜索条件。' : '没有找到存档，可以通过「导入其他存档」选择文件。'}</div>`;
  $('#save-location').textContent = `${state.folders.length} 个存档文件夹 · ${state.saves.length} 个存档 · ${state.roots[0] || 'Documents/Klei/OxygenNotIncluded'}`;
}
async function refreshSaves() {
  if (state.deleting || state.savesRefreshing) return false;
  state.savesRefreshing = true;
  $('#refresh-saves').disabled = true;
  $('#saves-error').hidden = true;
  renderSaves();
  try { const data = await (await api('/api/saves')).json(); state.saves = data.saves; state.folders = data.folders || []; state.roots = data.roots; return true; }
  catch (error) { $('#saves-error').textContent = `刷新存档列表失败：${error.message}`; $('#saves-error').hidden = false; toast(error.message, true); return false; }
  finally { state.savesRefreshing = false; $('#refresh-saves').disabled = false; renderSaves(); }
}
function sameSavePath(a, b) { return Boolean(a && b && a === b); }
function containsSavePath(folder, path) {
  if (!folder || !path) return false;
  const normalize = value => value.replaceAll('\\', '/').replace(/\/$/, '');
  return normalize(path).startsWith(`${normalize(folder)}/`);
}
function openSaves() { if (state.busy) return; renderSaves(); if (!$('#save-dialog').open) $('#save-dialog').showModal(); }
function confirmDeleteSave(id) {
  if (state.busy || state.savesRefreshing) return;
  const entry = state.folders.find(s => s.id === id);
  if (!entry?.revision) return;
  state.deleteTarget = structuredClone(entry);
  $('#delete-save-name').textContent = entry.name;
  $('#delete-save-path').textContent = entry.path;
  $('#delete-save-count').textContent = `将删除整个文件夹：${entry.saveCount} 个存档、${entry.backupCount} 个备份，共 ${entry.fileCount} 个文件（${fmt(entry.size / 1024 / 1024)} MB）。`;
  $('#delete-save-current').hidden = !containsSavePath(entry.path, state.data?.path);
  $('#delete-save-error').hidden = true;
  $('#delete-save-dialog').showModal();
}
$('#save-list').addEventListener('click', event => {
  const deletion = event.target.closest('[data-delete-folder]');
  if (deletion) return confirmDeleteSave(deletion.dataset.deleteFolder);
  const entry = event.target.closest('[data-save]'); if (entry) loadSave(entry.dataset.save);
});
$('#delete-save-confirm').addEventListener('click', async () => {
  if (!state.deleteTarget || state.busy || state.savesRefreshing) return;
  const entry = state.deleteTarget;
  state.deleting = true;
  setBusy(true, '正在删除整个存档文件夹…');
  $('#delete-save-confirm').textContent = '正在删除…';
  $('#delete-save-dialog').querySelectorAll('button').forEach(button => button.disabled = true);
  $('#refresh-saves').disabled = true;
  $('#delete-save-error').hidden = true;
  renderSaves();
  try {
    await jsonPost('/api/delete-save-folder', { id: entry.id, revision: entry.revision });
    state.saves = state.saves.filter(s => !containsSavePath(entry.path, s.path));
    state.folders = state.folders.filter(folder => folder.id !== entry.id);
    if (containsSavePath(entry.path, state.data?.path)) {
      state.data.path = null;
      state.data.sourceDeleted = true;
      $('#file-status').textContent = '原存档已删除 · 编辑保留';
      updateSummary();
    }
    $('#delete-save-dialog').close();
    state.deleting = false;
    const refreshed = await refreshSaves();
    toast(`已删除文件夹 ${entry.name} 及其中的全部内容${refreshed ? '' : '；列表刷新失败，可点击刷新重试'}`);
  } catch (error) {
    $('#delete-save-error').textContent = error.message;
    $('#delete-save-error').hidden = false;
  } finally {
    state.deleting = false;
    setBusy(false);
    $('#delete-save-confirm').textContent = '确认删除整个文件夹';
    $('#delete-save-dialog').querySelectorAll('button').forEach(button => button.disabled = false);
    $('#refresh-saves').disabled = state.savesRefreshing;
    renderSaves();
  }
});
$('#delete-save-dialog').addEventListener('cancel', event => { if (state.deleting) event.preventDefault(); });
$('#delete-save-dialog').addEventListener('close', () => { state.deleteTarget = null; });
$('#save-search').addEventListener('input', renderSaves);
$('#refresh-saves').addEventListener('click', refreshSaves);
['#choose-save', '#nav-saves', '#empty-open'].forEach(selector => $(selector).addEventListener('click', openSaves));
['#import-button', '#dialog-import'].forEach(selector => $(selector).addEventListener('click', () => $('#file-input').click()));
$('#file-input').addEventListener('change', () => upload($('#file-input').files[0]));
document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click', () => { if (!state.deleting) button.closest('dialog').close(); }));
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (!state.deleting && event.target === dialog) { const bounds = dialog.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close(); } }));
function selectWorkspace(mode) {
  $('#duplicants-workspace').hidden = mode !== 'duplicants';
  $('#geysers-workspace').hidden = mode !== 'geysers';
  $('#colony-workspace').hidden = mode !== 'colony';
  $('#routines-workspace').hidden = mode !== 'routines';
  $('#workspace-title').textContent = mode === 'geysers' ? '间歇泉与火山' : '复制人编辑器';
  $('#page-title').innerHTML = `${mode === 'geysers' ? '为殖民地，增添资源' : '让每位复制人，发挥潜能'}<span class="orange-period">.</span>`;
  $('#page-description').textContent = mode === 'geysers' ? '新增泉与火山，选择位置，调整喷发和休眠周期。' : '读取存档，调整属性，为下一周期做好准备。';
  $('#nav-editor').classList.toggle('active', mode === 'duplicants');
  $('#nav-geysers').classList.toggle('active', mode === 'geysers');
  $('#nav-colony').classList.toggle('active',mode==='colony');
  $('#nav-routines').classList.toggle('active',mode==='routines');
  if(mode==='colony'){$('#workspace-title').textContent='科技与打印舱';$('#page-title').textContent='为殖民地，开启新可能';$('#page-description').textContent='编辑科技解锁状态，调整打印舱等待时间。';}
  if(mode==='routines'){$('#workspace-title').textContent='作息表';$('#page-title').textContent='安排殖民地的每一天';$('#page-description').textContent='编辑作息时间段，调整成员分配。';scheduleEditor.refresh();}
  document.querySelectorAll('[data-workspace]').forEach(button => { button.classList.toggle('selected', button.dataset.workspace === mode); button.setAttribute('aria-pressed', String(button.dataset.workspace === mode)); });
}
$('#nav-editor').addEventListener('click', () => { selectWorkspace('duplicants'); window.scrollTo({ top: 0, behavior: 'smooth' }); });
$('#nav-geysers').addEventListener('click', () => selectWorkspace('geysers'));
$('#nav-colony').addEventListener('click',()=>selectWorkspace('colony'));
$('#nav-routines').addEventListener('click',()=>selectWorkspace('routines'));
document.querySelectorAll('[data-workspace]').forEach(button => button.addEventListener('click', () => selectWorkspace(button.dataset.workspace)));
function preview() {
  const list = state.duplicants.filter(d => differences(d).length);
  const groups = [...list.map(d => ({ name: d.name || '未命名', rows: differences(d) })), ...geyserEditor.preview(),...colonyEditor.preview(),...scheduleEditor.preview()];
  const previewValue = value => typeof value === 'boolean' ? value ? '是' : '否' : fmt(value);
  $('#changes-list').innerHTML = groups.length ? groups.map(g => `<div class="change-group"><h3>${esc(g.name)}</h3>${g.rows.map(row => `<div class="change-row"><span>${esc(row.label)}</span><span class="before">${esc(previewValue(row.before))}</span>${icon('arrow')}<span class="after">${esc(previewValue(row.after))}</span></div>`).join('')}</div>`).join('') : '<div class="empty-state">尚未修改任何数据。</div>';
  $('#changes-dialog').showModal();
}
$('#preview-button').addEventListener('click', preview);
$('#nav-changes').addEventListener('click', preview);
$('#help-button').addEventListener('click', () => $('#help-dialog').showModal());
$('#export-button').addEventListener('click', async () => {
  if (!state.data || state.busy || hasInvalidChanges()) return;
  setBusy(true, '正在校验并导出存档…');
  try {
    const response = await jsonPost('/api/export', { sessionId: state.data.sessionId, ...duplicantPayload(),colony:colonyEditor.payload(), geysers: geyserEditor.payload(),routines:scheduleEditor.payload() });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = state.data.filename.replace(/\.sav$/i, '') + '-edited.sav';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    state.lastExport = exportKey();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('存档已导出。将新文件放入游戏存档目录即可载入。');
  } catch (error) { toast(error.message, true); }
  finally { setBusy(false); }
});
$('#replace-button').addEventListener('click', async () => {
  if (!state.data?.path || state.busy || hasInvalidChanges() || $('#replace-button').disabled) return;
  setBusy(true, '正在校验、备份并替换存档…');
  try {
    const response = await jsonPost('/api/replace', { sessionId: state.data.sessionId, ...duplicantPayload(), colony: colonyEditor.payload(), geysers: geyserEditor.payload(),routines:scheduleEditor.payload() });
    const data = await response.json();
    await acceptSave(data, true);
    await refreshSaves();
    toast(`已替换并重新载入 ${data.filename}，原存档备份为 ${data.filename}.bak${data.replacement.archivedBackupPath ? '；此前的备份也已保留' : ''}`);
  } catch (error) {
    toast(error.message, true);
    $('#replace-error-detail').textContent = error.message;
    $('#replace-error-dialog').showModal();
  }
  finally { setBusy(false); }
});
$('#replace-error-export').addEventListener('click', () => {
  $('#replace-error-dialog').close();
  $('#export-button').click();
});
window.addEventListener('beforeunload', event => { if (pendingExport()) { event.preventDefault(); event.returnValue = ''; } });
document.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
document.addEventListener('drop', event => { if (event.dataTransfer.files.length) { event.preventDefault(); upload(event.dataTransfer.files[0]); } });
async function initialize() {
  try { state.catalog = await (await api('/api/catalog')).json(); await refreshSaves(); if (state.saves.length) await loadSave(state.saves[0].id, true); else $('#save-title').textContent = '导入你的第一份存档'; }
  catch (error) { $('#save-title').textContent = '等待导入存档'; toast(error.message, true); }
}
initialize();
