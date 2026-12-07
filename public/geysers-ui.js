const editable = ['name', 'worldId', 'x', 'y', 'rate', 'eruptionPeriod', 'eruptionDuration', 'activeCycles', 'dormantCycles', 'studied', 'uncovered'];
const labels = { name: '名称', worldId: '星球', x: '横坐标', y: '纵坐标', rate: '活跃期产量（kg/周期）', eruptionPeriod: '喷发间隔（秒）', eruptionDuration: '单次喷发时长（秒）', activeCycles: '活跃期（周期）', dormantCycles: '休眠期（周期）', studied: '已分析', uncovered: '已揭露' };
const leftOffset = width => Math.floor(width / 2) - width + 1;

export function createGeyserEditor({ esc, fmt, changed, toast }) {
  const $ = selector => document.querySelector(selector);
  let data = null, list = [], originals = [], selectedId = null;
  const current = () => list.find(g => g.id === selectedId);
  const typeOf = g => data?.geyserCapabilities.types.find(t => t.id === g.typeId);
  const before = g => originals.find(o => o.id === g.id);
  const worldName = id => data?.worlds.find(w => w.id === id)?.label || '未选择星球';
  const differences = g => g.isNew ? [{ label: '新增', before: '无', after: `${g.label} · ${worldName(g.worldId)} (${fmt(g.x)}, ${fmt(g.y)})` }] : editable.filter(key => g[key] !== before(g)[key]).map(key => ({ label: labels[key], before: key === 'worldId' ? worldName(before(g)[key]) : before(g)[key], after: key === 'worldId' ? worldName(g[key]) : g[key] }));
  const tolerance = 0.00001;
  function between(value, min, max) { return Number.isFinite(value) && value >= min - tolerance * Math.max(1, Math.abs(min), Math.abs(max)) && value <= max + tolerance * Math.max(1, Math.abs(min), Math.abs(max)); }
  function errorFor(g) {
    if (!differences(g).length) return '';
    if (!g.name.trim() || g.name.length > 80 || /[\x00-\x1f<>]/.test(g.name)) return '名称应为 1 至 80 个字符，不能包含控制字符或尖括号。';
    const t = typeOf(g), w = data.worlds.find(w => w.id === g.worldId);
    const positionChanged = g.isNew || ['worldId', 'x', 'y'].some(key => g[key] !== before(g)[key]);
    if (positionChanged) {
      if (!w || !Number.isInteger(g.x) || !Number.isInteger(g.y)) return '请选择星球并填写整数坐标。';
      const width = t?.width || 4;
      if (g.x + leftOffset(width) < 0 || g.y < 0 || g.x + Math.floor(width / 2) >= w.width || g.y + (t?.height || 4) > w.height) return '泉／火山占用区域超出所选星球边界。';
      if (list.some(o => {
        if (o.id === g.id || o.worldId !== g.worldId) return false;
        const ot = typeOf(o);
        const otherWidth = ot?.width || 4, gx = g.x + leftOffset(width), ox = o.x + leftOffset(otherWidth);
        return gx < ox + otherWidth && gx + width > ox && g.y < o.y + (ot?.height || 4) && g.y + (t?.height || 4) > o.y;
      })) return '所选位置与另一处泉／火山重叠，请调整坐标。';
    }
    const parametersChanged = g.isNew || ['rate', 'eruptionPeriod', 'eruptionDuration', 'activeCycles', 'dormantCycles'].some(key => g[key] !== before(g)[key]);
    if (parametersChanged) {
      if (!t) return '此类型暂不支持修改喷发参数。';
      if (!between(g.rate, ...t.rate)) return `活跃期产量应为 ${t.rate.join(' 至 ')} kg/周期。`;
      if (!between(g.eruptionPeriod, ...t.iterationLength)) return `喷发间隔应为 ${t.iterationLength.join(' 至 ')} 秒。`;
      if (!between(g.eruptionDuration / g.eruptionPeriod, ...t.iterationPercent)) return '单次喷发时长超出此类型的允许范围。';
      if (!Number.isFinite(g.activeCycles) || !Number.isFinite(g.dormantCycles) || g.activeCycles <= 0 || g.dormantCycles <= 0) return '活跃期和休眠期必须大于 0。';
      if (!between((g.activeCycles + g.dormantCycles) * 600, ...t.yearLength) || !between(g.activeCycles / (g.activeCycles + g.dormantCycles), ...t.yearPercent)) return '活跃与休眠的总时长或比例超出此类型的允许范围。';
    }
    return '';
  }
  function renderRoster() {
    const query = $('#geyser-search').value.trim().toLowerCase();
    $('#geyser-count').textContent = list.length;
    const visible = list.filter(g => `${g.name} ${g.label} ${worldName(g.worldId)}`.toLowerCase().includes(query));
    $('#geyser-roster').innerHTML = visible.map(g => `<button class="dupe-card geyser-card${g.id === selectedId ? ' selected' : ''}" data-geyser-id="${esc(g.id)}" aria-pressed="${g.id === selectedId}"><span class="geyser-symbol">${typeOf(g)?.category === '火山' ? '▲' : '♨'}</span><span><strong>${esc(g.name || '未命名')}${g.isNew ? '<small class="new-badge">待新增</small>' : differences(g).length ? '<i class="edited-dot"></i>' : ''}</strong><small>${esc(g.label)} · ${esc(worldName(g.worldId))}<br>坐标 (${fmt(g.x)}, ${fmt(g.y)})</small></span></button>`).join('') || `<div class="empty-state">${data ? '没有找到泉／火山，可以点击右上角新增。' : '请先导入存档。'}</div>`;
  }
  function renderDerived() {
    const g = current(); if (!g) return;
    const t = typeOf(g), w = data.worlds.find(w => w.id === g.worldId);
    $('#geyser-coordinate-hint').textContent = w ? `本星球底部定位格：X ${-leftOffset(t?.width || 4)}–${w.width - 1 - Math.floor((t?.width || 4) / 2)}，Y 0–${w.height - (t?.height || 4)}；占用 ${t?.width || 4} × ${t?.height || 4} 格。请先在游戏中清理空间并保留承托地面。` : '请选择星球。';
    $('#geyser-duration-hint').textContent = t ? `允许 ${fmt(g.eruptionPeriod * t.iterationPercent[0])}–${fmt(g.eruptionPeriod * t.iterationPercent[1])} 秒（间隔的 ${fmt(t.iterationPercent[0] * 100)}%–${fmt(t.iterationPercent[1] * 100)}%）。` : '';
    $('#geyser-activity-hint').textContent = t ? `活跃＋休眠共 ${fmt(t.yearLength[0] / 600)}–${fmt(t.yearLength[1] / 600)} 周期；活跃占 ${fmt(t.yearPercent[0] * 100)}%–${fmt(t.yearPercent[1] * 100)}%。` : '';
    $('#geyser-production').textContent = Number.isFinite(g.rate) && g.eruptionDuration > 0 && g.activeCycles > 0 && g.dormantCycles > 0 ? `喷发时约 ${fmt(g.rate * g.eruptionPeriod / (600 * g.eruptionDuration))} kg/s；计入休眠后平均 ${fmt(g.rate * g.activeCycles / (g.activeCycles + g.dormantCycles))} kg/周期。` : '填写有效参数后显示产量。';
    const error = errorFor(g); $('#geyser-validation').textContent = error; $('#geyser-validation').hidden = !error;
  }
  function renderDetail() {
    const g = current();
    if (!g) { $('#geyser-detail').innerHTML = '<div class="empty-state">选择一处泉／火山，或点击“新增泉／火山”。</div>'; return; }
    const t = typeOf(g);
    const input = (key, min, max, disabled = false) => `<label class="geyser-field"><span>${labels[key]}</span><input class="field-input" type="number" step="${['x', 'y'].includes(key) ? '1' : 'any'}" data-geyser-field="${key}" value="${Number.isFinite(g[key]) ? Number(g[key].toFixed(4)) : ''}" ${min !== undefined ? `min="${min}"` : ''} ${max !== undefined ? `max="${max}"` : ''} ${disabled ? 'disabled' : ''}></label>`;
    $('#geyser-detail').innerHTML = `<div class="detail-head"><div class="identity-main"><h3>${esc(g.name || '新增泉／火山')}</h3><div class="identity-sub">${g.isNew ? '导出后加入殖民地' : `编号 #${esc(g.instanceId)}`} · ${esc(g.label)}</div></div><button class="button quiet" data-geyser-action="${g.isNew ? 'cancel' : 'reset'}">${g.isNew ? '撤销新增' : '恢复原始值'}</button></div><div class="tab-content">
      ${g.isNew ? `<label class="geyser-field"><span>新增类型</span><select class="field-input" data-geyser-field="typeId" aria-label="新增泉／火山类型">${data.geyserCapabilities.types.map(type => `<option value="${esc(type.id)}" ${type.id === g.typeId ? 'selected' : ''}>${esc(type.label)} · ${type.category}${type.existing ? ' · 存档已有' : ''}</option>`).join('')}</select></label>` : `<button class="button secondary small" data-geyser-action="duplicate">以此参数新增一处</button>`}
      <label class="geyser-field"><span>名称</span><input class="field-input" data-geyser-field="name" value="${esc(g.name)}" maxlength="80" aria-label="泉／火山名称"></label>
      <div class="section-heading"><h4>放置位置</h4></div><label class="geyser-field"><span>所在星球</span><select class="field-input" data-geyser-field="worldId" aria-label="所在星球">${g.worldId === null ? '<option value="">选择星球…</option>' : ''}${data.worlds.map(w => `<option value="${w.id}" ${w.id === g.worldId ? 'selected' : ''}>${esc(w.label)}${w.discovered ? '' : ' · 尚未探索'}</option>`).join('')}</select></label>
      <div class="geyser-grid">${input('x', 0)}${input('y', 0)}</div><p id="geyser-coordinate-hint" class="geyser-hint"></p>
      <div class="section-heading"><div><h4>喷发参数</h4><p>${t ? `喷出温度 ${fmt(t.temperature - 273.15)} °C · 使用此类型的游戏参数范围。` : '未知或模组类型的喷发参数只供查看。'}</p></div></div>
      <div class="geyser-grid">${input('rate', t?.rate[0], t?.rate[1], !t)}${input('eruptionPeriod', t?.iterationLength[0], t?.iterationLength[1], !t)}${input('eruptionDuration', 0, undefined, !t)}</div><p id="geyser-duration-hint" class="geyser-hint"></p>
      <div class="geyser-grid">${input('activeCycles', 0, undefined, !t)}${input('dormantCycles', 0, undefined, !t)}</div><p id="geyser-activity-hint" class="geyser-hint"></p><p id="geyser-production" class="geyser-production"></p>
      <div class="geyser-checkboxes"><label><input type="checkbox" data-geyser-field="studied" ${g.studied ? 'checked' : ''}>已分析</label><label><input type="checkbox" data-geyser-field="uncovered" ${g.uncovered ? 'checked' : ''}>已揭露</label></div>
      <p id="geyser-validation" class="geyser-validation" role="status" hidden></p>
      <div class="info-note"><span>坐标以所选星球左下角为原点。编辑器检查星球边界和其他泉／火山的重叠；地形和建筑需要在游戏中确认。揭露状态不会清除覆盖地形。</span></div></div>`;
    renderDerived();
  }
  function notify() { renderRoster(); renderDerived(); changed(); }
  function add(source) {
    if (!data || data.geyserCapabilities.reason || !data.geyserCapabilities.types.length) return;
    if (list.filter(g => g.isNew).length >= 100) return toast('每次最多新增 100 个泉／火山', true);
    const t = source ? typeOf(source) : data.geyserCapabilities.types[0];
    if (!t) return toast('此类型暂不支持新增', true);
    const g = { id: `new:${crypto.randomUUID()}`, isNew: true, typeId: t.id, label: t.label, name: `${t.label}（新增）`, worldId: source?.worldId ?? data.worlds.find(w => w.discovered)?.id ?? data.worlds[0]?.id, x: NaN, y: NaN, ...(source ? Object.fromEntries(['rate', 'eruptionPeriod', 'eruptionDuration', 'activeCycles', 'dormantCycles'].map(key => [key, source[key]])) : structuredClone(t.defaults)), studied: source?.studied ?? false, uncovered: true };
    list.push(g); selectedId = g.id; $('#geyser-search').value = ''; renderRoster(); renderDetail(); changed();
  }
  $('#add-geyser').addEventListener('click', () => add());
  $('#geyser-search').addEventListener('input', renderRoster);
  $('#geyser-roster').addEventListener('click', event => { const button = event.target.closest('[data-geyser-id]'); if (button) { selectedId = button.dataset.geyserId; renderRoster(); renderDetail(); } });
  $('#geyser-detail').addEventListener('input', event => {
    const el = event.target, g = current(), key = el.dataset.geyserField;
    if (!g || !key || el.tagName === 'SELECT') return;
    g[key] = el.type === 'checkbox' ? el.checked : key === 'name' ? el.value : el.value === '' ? NaN : Number(el.value);
    if (key === 'name') $('#geyser-detail h3').textContent = g.name || '新增泉／火山';
    notify();
  });
  $('#geyser-detail').addEventListener('change', event => {
    const el = event.target, g = current(), key = el.dataset.geyserField;
    if (!g || el.tagName !== 'SELECT') return;
    if (key === 'worldId') g.worldId = el.value === '' ? null : Number(el.value);
    if (key === 'typeId' && g.isNew) {
      const type = data.geyserCapabilities.types.find(t => t.id === el.value);
      g.typeId = type.id; g.label = type.label; g.name = `${type.label}（新增）`; Object.assign(g, structuredClone(type.defaults));
    }
    renderDetail(); notify();
  });
  $('#geyser-detail').addEventListener('click', event => {
    const action = event.target.closest('[data-geyser-action]')?.dataset.geyserAction, g = current();
    if (!g || !action) return;
    if (action === 'duplicate') return add(g);
    if (action === 'cancel') { list = list.filter(o => o.id !== g.id); selectedId = list[0]?.id || null; }
    if (action === 'reset') { list[list.indexOf(g)] = structuredClone(before(g)); toast('已恢复此泉／火山的原始数据'); }
    renderRoster(); renderDetail(); changed();
  });
  return {
    load(value) { data = value; originals = structuredClone(value.geysers); list = structuredClone(value.geysers); selectedId = list[0]?.id || null; $('#geyser-search').value = ''; $('#add-geyser').disabled = Boolean(value.geyserCapabilities.reason) || !value.geyserCapabilities.types.length; $('#geyser-capability').textContent = value.geyserCapabilities.reason || `可新增 ${value.geyserCapabilities.types.length} 种泉／火山，支持当前存档尚不存在的类型。`; renderRoster(); renderDetail(); },
    payload() { return { edits: list.filter(g => !g.isNew && differences(g).length).map(g => ({ id: g.id, typeId: g.typeId, ...Object.fromEntries(editable.map(key => [key, g[key]])) })), additions: list.filter(g => g.isNew).map(g => ({ typeId: g.typeId, ...Object.fromEntries(editable.map(key => [key, g[key]])) })) }; },
    count() { return list.reduce((n, g) => n + differences(g).length, 0); },
    invalid() { return list.some(g => errorFor(g)); },
    preview() { return list.filter(g => differences(g).length).map(g => ({ name: `${g.name || '未命名'}${g.isNew ? ' · 待新增' : ' · 泉／火山'}`, rows: g.isNew ? [...differences(g), ...editable.filter(key => !['name', 'x', 'y', 'worldId'].includes(key)).map(key => ({ label: labels[key], before: '—', after: g[key] }))] : differences(g) })); },
  };
}
