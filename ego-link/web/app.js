'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
let currentTask = null, voiceSessionId = null;

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString('zh-CN', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}
function fmtAge(ms) {
  if (ms == null) return '';
  if (ms < 1000) return ms + ' ms 前';
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' s 前';
  return (ms / 60000).toFixed(1) + ' min 前';
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function api(url, options) {
  const res = await fetch(url, options);
  return res.json();
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
function setConn(state, text) {
  const el = $('#conn'); el.className = 'conn ' + state; $('#connText').textContent = text;
}

/* ---------------- 数据视图 ---------------- */
function renderCards(items) {
  const cards = $('#cards');
  if (!items.length) { cards.innerHTML = '<div class="empty">等待开发板上报第一条观测…</div>'; return; }
  cards.innerHTML = items.map((o) => {
    const staleTag = o.stale ? '<span class="stale-tag">未更新</span>' : '';
    const tq = o.time_quality === 'wallclock' ? '墙钟' : o.time_quality === 'relative' ? '相对时间' : '未标明';
    const obs = o.time_quality === 'relative' ? `上电后 ${o.uptime_ms != null ? (o.uptime_ms / 1000).toFixed(1) : '?'} s` : fmtTime(o.observed_at);
    return `<div class="card ${o.stale ? 'stale' : ''}">
      <div class="src"><span>${esc(o.device_id)} / ${esc(o.source)}</span><span class="badge ${o.source_type}">${o.source_type}</span></div>
      <div class="val">${esc(String(o.value))}<span class="unit">${esc(o.unit)}</span></div>
      <div class="meta">采集 ${esc(obs)} <span class="badge">${tq}</span><br>接收 ${fmtTime(o.received_at)} · ${fmtAge(o.age_ms)} ${staleTag}</div>
    </div>`;
  }).join('');
}
function renderTable(items) {
  $('#obsTable tbody').innerHTML = items.map((o) => `<tr>
    <td class="rid">${esc(o.record_id)}</td><td>${esc(o.device_id)} / ${esc(o.source)}</td>
    <td>${esc(String(o.value))} ${esc(o.unit)}</td><td><span class="badge ${o.source_type}">${o.source_type}</span></td>
    <td>${o.time_quality === 'relative' ? '相对 ' + esc(String(o.uptime_ms)) + 'ms' : fmtTime(o.observed_at)}</td>
    <td>${fmtTime(o.received_at)}</td><td class="st-${o.status}">${o.status}${o.request_id ? ' · ' + esc(o.request_id) : ''}</td>
  </tr>`).join('');
}
const STEP_LABELS = { pending: '已提交', accepted: '设备接收', completed: '完成', failed: '失败', expired: '超时', cancelled: '已取消' };
function renderTask(task) {
  const el = $('#taskState'); const st = task.status;
  let html = `<span class="rid">${esc(task.request_id)}</span>`;
  if (['pending', 'accepted', 'completed'].includes(st)) {
    const end = st === 'completed' ? 3 : st === 'accepted' ? 2 : 1;
    html += ['pending', 'accepted', 'completed'].map((s, i) => {
      const cls = i < end ? 'done' : i === end ? 'active' : '';
      return `<span class="step ${cls}"><span class="num">${i + 1}</span>${STEP_LABELS[s]}</span>`;
    }).join('<span class="muted">→</span>');
    if (st === 'completed' && task.result_record_id) html += `<span class="st-ok">新观测 ${esc(task.result_record_id)}</span>`;
  } else {
    html += `<span class="${st === 'failed' ? 'st-failed' : 'st-stale'}">${STEP_LABELS[st] || st}</span>`;
    if (task.error) html += `<span class="muted">${esc(task.error)}</span>`;
  }
  el.innerHTML = html;
  const btn = $('#sampleBtn');
  btn.disabled = st === 'pending' || st === 'accepted';
  btn.textContent = btn.disabled ? '等待设备响应…' : '采集一次最新数据';
}
async function refreshData() {
  try {
    const latest = await api('/api/observations/latest');
    const obs = await api('/api/observations?limit=20');
    renderCards(latest.items); renderTable(obs.items);
    setConn('online', `已连接 · ${latest.items.length} 路数据源`);
    if (currentTask) {
      const t = await api('/api/tasks/' + currentTask.request_id);
      currentTask = t; renderTask(t);
    }
  } catch (e) { setConn('offline', '服务不可达'); }
}
async function sampleOnce() {
  $('#sampleBtn').disabled = true;
  try {
    const latest = await api('/api/observations/latest');
    const deviceId = latest.items[0]?.device_id || $('#evtDevice').value.trim() || 'DEV-TEST';
    const res = await post('/api/tasks', { device_id: deviceId, action: 'sample_once', origin: 'web' });
    currentTask = res.task; renderTask(currentTask); await refreshData();
  } catch (e) { $('#taskState').innerHTML = `<span class="st-failed">下发失败：${esc(e.message)}</span>`; }
}

/* ---------------- 事件反馈 ---------------- */
async function loadEvents() {
  const res = await api('/api/events');
  $('#evtList').innerHTML = res.items.slice().reverse().map((e) => `
    <div class="item"><div class="row">
      <span><b>${esc(e.kind)}</b> · ${esc(e.device_id)}</span>
      <span>${e.remote_received ? '<span class="badge live">远端已收</span>' : '<span class="badge">仅本地</span>'}</span>
    </div><div class="muted">${fmtTime(e.created_at)} · ${esc(e.event_id)} · ${esc(e.source_type)}</div>
    <div class="row" style="margin-top:8px">
      ${e.viewer_response ? `<span class="badge live">回应: ${esc(e.viewer_response)}</span>` :
        `<button class="btn ghost mini" data-resp="ack" data-id="${esc(e.event_id)}">回应</button>
         <button class="btn ghost mini" data-resp="ignore" data-id="${esc(e.event_id)}">忽略</button>
         <button class="btn ghost mini" data-resp="cancel" data-id="${esc(e.event_id)}">取消</button>`}
    </div></div>`).join('') || '<div class="muted">暂无事件</div>';
  $$('#evtList [data-resp]').forEach((b) => b.addEventListener('click', async () => {
    await post(`/api/events/${b.dataset.id}/response`, { response: b.dataset.resp }); loadEvents();
  }));
}
async function triggerEvent() {
  const ev = await post('/api/events', {
    device_id: $('#evtDevice').value.trim() || 'DEV-TEST',
    kind: $('#evtKind').value, local_ack: $('#evtAck').checked,
  });
  $('#evtDevice').value = ev.event.device_id;
  await loadEvents();
}

/* ---------------- 语言语音 ---------------- */
async function runIntent() {
  const text = $('#intentText').value.trim();
  if (!text) return;
  const r = await post('/api/intent', { text });
  let html = `<div class="kv"><b>输入</b><span>${esc(r.text)}</span>
    <b>意图</b><span>${esc(r.intent || '—')}</span><b>工具</b><span>${esc(r.tool || '—')}</span>
    <b>参数</b><span>${esc(JSON.stringify(r.args || {}))}</span><b>模式</b><span class="badge rule_based">${esc(r.mode)}</span>
    <b>需澄清</b><span>${r.need_clarification ? '是' : '否'}</span><b>回复</b><span>${esc(r.reply || r.error || '')}</span></div>`;
  if (r.intent === 'request_sample') html += '<button class="btn" id="intentSample" style="margin-top:12px">执行：下发采集任务</button>';
  $('#intentResult').innerHTML = html;
  const b = $('#intentSample');
  if (b) b.addEventListener('click', sampleOnce);
}
async function voiceStage(stage, extra) {
  if (!voiceSessionId) return;
  try { await post(`/api/voice/${voiceSessionId}/stage`, { stage, ...(extra || {}) }); await renderVoice(); }
  catch (e) { $('#voiceState').textContent = '阶段失败: ' + e.message; }
}
async function renderVoice() {
  if (!voiceSessionId) return;
  const s = await api('/api/voice/' + voiceSessionId);
  const names = { idle: '空闲', recording: '录音中', asr: '识别中', task: '执行任务', tts: '合成中', playing: '播报中', clarifying: '澄清中', cancelled: '已取消' };
  $('#voiceState').innerHTML = `<div class="kv"><b>会话</b><span>${esc(s.session_id)}</span>
    <b>当前状态</b><span class="badge ${s.state === 'cancelled' ? 'rejected' : 'live'}">${names[s.state] || s.state}</span>
    <b>识别文本</b><span>${esc(s.transcript || '—')}</span><b>音频来源</b><span>${esc(s.audio_source)} / ${esc(s.run_location)}</span></div>
    <div class="row" style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">
      <button class="btn ghost mini" data-stage="recording">开始录音</button>
      <button class="btn ghost mini" data-stage="asr">识别</button>
      <button class="btn ghost mini" data-stage="playing">播报</button>
      <button class="btn ghost mini" data-stage="idle">回到空闲</button>
    </div>
    <div class="muted" style="margin-top:8px">阶段记录 ${(s.stages || []).length} 条；取消后迟到结果返回 409，不会重新播报。</div>`;
  $$('#voiceState [data-stage]').forEach((b) => b.addEventListener('click', () => voiceStage(b.dataset.stage)));
}
async function startVoice() {
  const r = await post('/api/voice/session', {
    device_id: $('#voiceDevice').value.trim() || 'DEV-TEST', audio_source: $('#voiceSource').value,
  });
  voiceSessionId = r.session.session_id;
  await renderVoice();
}
async function cancelVoice() {
  if (!voiceSessionId) return;
  await post(`/api/voice/${voiceSessionId}/cancel`, {});
  await renderVoice();
}

/* ---------------- 视觉 ---------------- */
async function loadImages() {
  const res = await api('/api/images');
  const items = res.items.slice().reverse();
  $('#imgList').innerHTML = items.map((i) => `<div class="item"><div class="row">
    <span>${esc(i.status)} · ${esc(i.device_id)}</span><span class="badge ${i.source_type}">${i.source_type}</span></div>
    <div class="muted">${esc(i.image_id)} · 采集 ${fmtTime(i.captured_at)} · ${esc(i.run_location)}</div></div>`).join('') || '<div class="muted">暂无图像</div>';
  const sel = $('#infImage');
  sel.innerHTML = items.map((i) => `<option value="${esc(i.image_id)}">${esc(i.image_id)} (${esc(i.status)})</option>`).join('');
}
async function recordImage() {
  await post('/api/images', {
    device_id: $('#imgDevice').value.trim() || 'DEV-TEST',
    status: $('#imgStatus').value, run_location: 'device', source_type: 'synthetic',
    note: '界面操作记录，非真实摄像头采集',
  });
  await loadImages();
}
async function loadInferences() {
  const res = await api('/api/inferences');
  $('#infList').innerHTML = res.items.slice().reverse().map((i) => {
    const f = i.feedback || {};
    return `<div class="item"><div class="row"><span>${esc(i.label)}</span>
      <span class="badge ${f.level === 'ok' ? 'live' : f.level}">${esc(f.level)}</span></div>
      <div class="muted">${esc(f.text || '')}</div>
      <div class="muted">${esc(i.model_version)} · ${esc(i.run_location)} · 分数 ${i.score == null ? '—' : i.score}</div>
      ${f.can_retry && !i.corrected_label ? `<button class="btn ghost mini" data-correct="${esc(i.inference_id)}">人工纠正</button>` : ''}</div>`;
  }).join('') || '<div class="muted">暂无推理结果</div>';
  $$('#infList [data-correct]').forEach((b) => b.addEventListener('click', async () => {
    const label = prompt('纠正后的标签：', '画面不可用');
    if (!label) return;
    await post(`/api/inferences/${b.dataset.correct}/correct`, { label, note: '用户纠正' });
    await loadInferences();
  }));
}
async function submitInference() {
  const imageId = $('#infImage').value;
  if (!imageId) { alert('请先记录一次图像采集'); return; }
  await post('/api/inferences', {
    image_id: imageId, label: $('#infLabel').value.trim() || 'unknown',
    score: Number($('#infScore').value), score_type: 'confidence',
    model_version: $('#infModel').value.trim() || 'baseline-v1',
    run_location: 'target_device', source_type: 'synthetic', status: 'ok',
  });
  await loadInferences();
}

/* ---------------- 状态上下文 ---------------- */
async function computeState() {
  const r = await post('/api/states', { device_id: $('#stDevice').value.trim() || 'DEV-TEST', source: $('#stSource').value.trim() || 'touch' });
  await loadStates();
}
async function loadStates() {
  const res = await api('/api/states');
  const names = { not_attempted: '未尝试', failed: '失败', success: '成功', stale: '陈旧' };
  $('#stList').innerHTML = res.items.slice().reverse().map((s) => `<div class="item"><div class="row">
    <span>${esc(s.source)} · ${names[s.status] || s.status}</span>
    <span class="badge ${s.status === 'success' ? 'live' : s.status === 'failed' ? 'rejected' : ''}">${esc(s.value == null ? '—' : String(s.value))}</span></div>
    <div class="muted">${esc(s.reason)} · ${esc(s.based_on || '')} ${s.age_ms != null ? fmtAge(s.age_ms) : ''}</div></div>`).join('') || '<div class="muted">暂无状态</div>';
}
async function refreshContext() {
  const c = await api('/api/context');
  $('#ctxBox').innerHTML = `<div class="kv">
    <b>规则版本</b><span>${esc(c.rule_version)}</span>
    <b>已知事实</b><span>${c.known.map((k) => esc(k.key + '=' + k.value)).join('、') || '—'}</span>
    <b>待确认</b><span>${c.pending.map((p) => esc(p.key + ' (' + p.because + ')')).join('、') || '—'}</span>
    <b>证据</b><span>${c.evidence.map((e) => esc(e.source + ':' + e.record_id)).join('、') || '—'}</span>
    <b>规则</b><span>${c.rules.map((r) => esc(r.key + '=' + r.value)).join('、') || '—'}</span></div>
    <div class="muted" style="margin-top:8px">${esc(c.disclaimer)}</div>`;
}
async function refreshPrefs() {
  const r = await api('/api/preferences');
  $('#prefBox').innerHTML = r.items.length
    ? r.items.slice().reverse().map((p) => `<div>${esc(p.key)} = <b>${esc(p.value)}</b> · ${esc(p.scope)} · ${esc(p.rule_version)}</div>`).join('')
    : '当前无显式偏好（默认）';
}

/* ---------------- 测试 ---------------- */
async function runTests() {
  const out = $('#testOut'); out.textContent = '运行中…';
  const dev = $('#evtDevice').value.trim() || 'DEV-TEST';
  const results = [];
  const rec = async (id, name, fn) => {
    try {
      const r = await fn();
      const ok = r.ok === true;
      results.push(`${ok ? 'PASS' : 'FAIL'} ${id} ${name}${r.detail ? ' — ' + r.detail : ''}`);
    } catch (e) { results.push(`FAIL ${id} ${name} — ${e.message}`); }
    out.textContent = results.join('\n');
  };
  await rec('T01a', '真实采集上行', async () => {
    const r = await post('/api/observations', { device_id: dev, source: 'selftest', value: 42, unit: 'raw', status: 'ok', time_quality: 'relative', uptime_ms: 1000, source_type: 'synthetic', note: 'T01a 自检' });
    return { ok: !!r.record_id, detail: r.record_id };
  });
  await rec('T01b', '远程重新采集', async () => {
    const t = await post('/api/tasks', { device_id: dev, action: 'sample_once' });
    const ack = await post(`/api/tasks/${t.task.request_id}/ack`, {});
    const res = await post(`/api/tasks/${t.task.request_id}/result`, { observation: { source: 'touch', value: 77, unit: 'raw', status: 'ok', time_quality: 'relative', uptime_ms: 2000, source_type: 'synthetic' } });
    return { ok: ack.ok && res.status === 'completed', detail: t.task.request_id };
  });
  await rec('T01c', '超时旧值不冒充', async () => {
    const t = await post('/api/tasks', { device_id: dev, action: 'sample_once', expires_at: new Date(Date.now() - 1000).toISOString() });
    const res = await post(`/api/tasks/${t.task.request_id}/result`, { observation: { source: 'touch', value: 1, unit: 'raw', time_quality: 'relative', uptime_ms: 1, source_type: 'synthetic' } });
    return { ok: res.error && /expired/.test(res.error), detail: '过期结果被拒' };
  });
  await rec('T02', '语言映射到工具', async () => {
    const r = await post('/api/intent', { text: '重新采集一次' });
    return { ok: r.intent === 'request_sample' && r.tool === 'task.create', detail: r.mode };
  });
  await rec('T03', '图像+推理+纠错', async () => {
    const i = await post('/api/images', { device_id: dev, status: 'ok', source_type: 'synthetic' });
    const inf = await post('/api/inferences', { image_id: i.image.image_id, label: '画面可用', score: 0.9, score_type: 'confidence', model_version: 'selftest', source_type: 'synthetic' });
    const c = await post(`/api/inferences/${inf.inference.inference_id}/correct`, { label: '画面不可用' });
    return { ok: !!c.inference.corrected_label, detail: c.feedback.level };
  });
  await rec('T04', '低分拒识', async () => {
    const i = await post('/api/images', { device_id: dev, status: 'ok', source_type: 'synthetic' });
    const inf = await post('/api/inferences', { image_id: i.image.image_id, label: 'unknown', score: 0.2, status: 'rejected', source_type: 'synthetic' });
    return { ok: ['low', 'unknown'].includes(inf.feedback.level), detail: inf.feedback.text };
  });
  await rec('T05', '取消后迟到结果隔离', async () => {
    const r = await post('/api/voice/session', { device_id: dev });
    const id = r.session.session_id;
    await post(`/api/voice/${id}/cancel`, {});
    const late = await post(`/api/voice/${id}/stage`, { stage: 'playing' });
    return { ok: !!late.error && /cancelled/.test(late.error), detail: '迟到阶段被拒' };
  });
  await rec('T06', '陈旧来源区分', async () => {
    await post('/api/observations', { device_id: dev, source: 'stale_test', value: 5, unit: 'raw', time_quality: 'wallclock', observed_at: new Date(Date.now() - 3600000).toISOString(), source_type: 'synthetic' });
    const r = await post('/api/states', { device_id: dev, source: 'stale_test' });
    return { ok: r.state.status === 'stale', detail: r.state.reason };
  });
  await rec('T07', '无解不判故障', async () => {
    await post('/api/observations', { device_id: dev, source: 'gnss', value: null, unit: 'latlon', status: 'no_fix', time_quality: 'relative', uptime_ms: 100, source_type: 'synthetic' });
    const r = await post('/api/states', { device_id: dev, source: 'gnss' });
    return { ok: r.state.status === 'failed' && !/故障/.test(r.state.reason), detail: r.state.reason };
  });
  await rec('T08', '偏好与提醒去重', async () => {
    await post('/api/preferences/reset', {});
    const a = await post('/api/prompts', { device_id: dev, event_type: 'selftest', fingerprint: 'T08:' + Date.now() });
    await post('/api/preferences', { key: 'reminder', value: 'off' });
    const b = await post('/api/prompts', { device_id: dev, event_type: 'selftest', fingerprint: 'T08:' + Date.now() });
    return { ok: a.created === true && b.created === false && b.by === 'preference', detail: b.reason };
  });
  await rec('T09', '端云能力表', async () => {
    const c = await api('/api/capabilities');
    return { ok: !!c.local && !!c.network, detail: '本地与联网能力分列' };
  });
  await rec('T10', '补传时间分离', async () => {
    const e = await post('/api/network/events', { device_id: dev, state: 'local_saved', note: 'T10' });
    const r = await post(`/api/network/events/${e.event.net_id}/received`, {});
    return { ok: r.event.state === 'received' && r.event.original_at && r.event.retry_at, detail: '原始时间与补传时间均保留' };
  });
  await rec('T11', '重复/过期命令', async () => {
    const t = await post('/api/tasks', { device_id: dev, action: 'sample_once', expires_at: new Date(Date.now() - 1000).toISOString() });
    const chk = await api('/api/robustness/check');
    return { ok: chk.expired > 0, detail: `过期任务 ${chk.expired}` };
  });
  await rec('T12', '用户理解记录', async () => {
    const r = await post('/api/test-runs', { round: 1, participant_code: 'ANON-SELFTEST', task: '自检', success: true, duration_ms: 1, note: '脚本自检，非真人测试' });
    return { ok: !!r.run.run_id, detail: '仅脚本自检，不计入真人测试' };
  });
  const passed = results.filter((r) => r.startsWith('PASS')).length;
  out.textContent = results.join('\n') + `\n\n通过 ${passed}/${results.length}。真实模型/硬件能力需另行留证。`;
  await refreshReport();
}
async function refreshReport() {
  const r = await api('/api/tests/report');
  const rows = r.by_case || [];
  $('#reportBox').innerHTML = rows.length
    ? `<table class="report-table"><thead><tr><th>用例</th><th>通过</th><th>失败</th><th>部分</th><th>未验证</th></tr></thead><tbody>
       ${rows.map((x) => `<tr><td>${esc(x.case_id)}</td><td class="pass">${x.pass}</td><td class="fail">${x.fail}</td><td class="partial">${x.partial}</td><td class="not_verified">${x.not_verified}</td></tr>`).join('')}
       </tbody></table><div class="muted" style="margin-top:10px">${esc(r.honest_note)}</div>`
    : '<div class="muted">暂无测试记录。运行 T01–T12 后显示。</div>';
}

/* ---------------- 引导 ---------------- */
$$('.tab').forEach((b) => b.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.remove('active'));
  $$('.view').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  $('#view-' + b.dataset.tab).classList.add('active');
  if (b.dataset.tab === 'feedback') loadEvents();
  if (b.dataset.tab === 'vision') { loadImages(); loadInferences(); }
  if (b.dataset.tab === 'state') { loadStates(); refreshContext(); refreshPrefs(); }
  if (b.dataset.tab === 'tests') refreshReport();
}));

$('#sampleBtn').addEventListener('click', sampleOnce);
$('#refreshBtn').addEventListener('click', refreshData);
$('#evtBtn').addEventListener('click', triggerEvent);
$('#intentBtn').addEventListener('click', runIntent);
$('#voiceStart').addEventListener('click', startVoice);
$('#voiceCancel').addEventListener('click', cancelVoice);
$('#imgBtn').addEventListener('click', recordImage);
$('#infBtn').addEventListener('click', submitInference);
$('#stBtn').addEventListener('click', computeState);
$('#ctxBtn').addEventListener('click', refreshContext);
$('#prefOff').addEventListener('click', async () => { await post('/api/preferences', { key: 'reminder', value: 'off' }); await refreshPrefs(); });
$('#prefReset').addEventListener('click', async () => { await post('/api/preferences/reset', {}); await refreshPrefs(); });
$('#runTests').addEventListener('click', runTests);
$('#reportBtn').addEventListener('click', refreshReport);

setInterval(() => { $('#clock').textContent = new Date().toLocaleString('zh-CN', { hour12: false }); }, 1000);
async function boot() {
  try { const h = await api('/api/health'); $('#ver').textContent = h.rule_version; } catch (e) {}
  await refreshData();
}
boot();
setInterval(refreshData, 3000);
