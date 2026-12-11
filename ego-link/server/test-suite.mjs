/**
 * T01–T12 共同测试用例执行器
 * 每条用例实际调用接口，结果写回 /api/tests，并生成报告。
 * 运行：node test-suite.mjs
 *
 * 诚实标注：
 *  - synthetic：脚本自检数据，不计入真实硬件/模型能力
 *  - replay：有来源标注的回放
 *  - live：真实设备/模型产生，需现场单独留证
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8080';
const DEV = process.env.DEV || 'TEST-DEV';
const VERSION = process.env.VERSION || 'v1.0';

async function api(path, method = 'GET', body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let json;
  try { json = await res.json(); } catch (e) { json = { parse_error: true, raw: String(e) }; }
  return { http: res.status, ...json };
}
const post = (p, b) => api(p, 'POST', b);

const results = [];
async function record(caseId, name, expected, fn) {
  let result = 'not_verified', actual = '', evidence = null;
  try {
    const r = await fn();
    result = r.pass ? 'pass' : 'fail';
    actual = r.actual || '';
    evidence = r.evidence || null;
  } catch (e) {
    result = 'fail'; actual = 'EXCEPTION ' + e.message;
  }
  await post('/api/tests', {
    case_id: caseId, version: VERSION, run: 'suite-' + Date.now(),
    input: name, expected, actual, result, run_location: 'local', evidence,
  });
  results.push({ case_id: caseId, name, result, actual });
  console.log(`${result.toUpperCase().padEnd(12)} ${caseId} ${name}\n             ${actual}`);
}

function obs(payload) {
  return { device_id: DEV, source: 'touch', value: 123, unit: 'raw', status: 'ok',
    time_quality: 'relative', uptime_ms: 1000, source_type: 'synthetic', ...payload };
}

await record('T01a', '真实采集上行', '观测被接收并返回 record_id', async () => {
  const r = await post('/api/observations', obs({ source: 't01a', note: '脚本自检，非真实设备' }));
  return { pass: r.http === 201 && !!r.record_id, actual: `HTTP ${r.http} ${r.record_id || ''}`, evidence: { record_id: r.record_id } };
});

await record('T01b', '远程重新采集', '新观测关联 request_id，非旧值', async () => {
  const t = await post('/api/tasks', { device_id: DEV, action: 'sample_once' });
  const ack = await post(`/api/tasks/${t.task.request_id}/ack`, {});
  const res = await post(`/api/tasks/${t.task.request_id}/result`, {
    observation: obs({ request_id: t.task.request_id, note: 'synthetic 自检' }),
  });
  const pass = ack.ok === true && res.status === 'completed' && !!res.observation?.request_id;
  return { pass, actual: `ack=${ack.status} result=${res.status} rid=${res.observation?.request_id || '—'}`,
    evidence: { request_id: t.task.request_id, record_id: res.observation?.record_id } };
});

await record('T01c', '断电/超时', '过期任务的结果被拒绝，旧值不标为本次完成', async () => {
  const t = await post('/api/tasks', { device_id: DEV, action: 'sample_once', expires_at: new Date(Date.now() - 2000).toISOString() });
  const r = await post(`/api/tasks/${t.task.request_id}/result`, { observation: obs() });
  return { pass: r.http === 409 && /expired/.test(r.error || ''), actual: `HTTP ${r.http} ${r.error || ''}` };
});

await record('T02', '语言映射查询/采集', '区分查询旧数据与请求新采集，标注 rule_based', async () => {
  const q = await post('/api/intent', { text: '查看上次数据' });
  const s = await post('/api/intent', { text: '重新采集一次' });
  const pass = q.intent === 'query_latest' && s.intent === 'request_sample' && q.mode === 'rule_based';
  return { pass, actual: `query=${q.intent} sample=${s.intent} mode=${q.mode}`,
    evidence: { note: '规则映射自检；真实语音需模型服务留证' } };
});

await record('T03', '视觉结果与纠错', '图像+推理+人工纠正可对应', async () => {
  const img = await post('/api/images', { device_id: DEV, status: 'ok', source_type: 'synthetic', note: '自检' });
  const inf = await post('/api/inferences', { image_id: img.image.image_id, label: '画面可用', score: 0.9,
    score_type: 'confidence', model_version: 'selftest', source_type: 'synthetic' });
  const c = await post(`/api/inferences/${inf.inference.inference_id}/correct`, { label: '画面不可用', note: '自检纠正' });
  return { pass: !!c.inference?.corrected_label && inf.feedback.level === 'ok',
    actual: `${inf.feedback.level} -> ${c.feedback.level}`, evidence: { image_id: img.image.image_id } };
});

await record('T04', '低置信度/异常输出', '低分或未知被拒识，不伪造事实', async () => {
  const img = await post('/api/images', { device_id: DEV, status: 'ok', source_type: 'synthetic' });
  const low = await post('/api/inferences', { image_id: img.image.image_id, label: 'unknown', score: 0.2, status: 'rejected', source_type: 'synthetic' });
  return { pass: ['low', 'unknown'].includes(low.feedback.level), actual: low.feedback.text };
});

await record('T05', '取消与迟到结果', '取消后迟到阶段被拒，不重新播报', async () => {
  const s = await post('/api/voice/session', { device_id: DEV, audio_source: 'near_edge' });
  const id = s.session.session_id;
  await post(`/api/voice/${id}/cancel`, {});
  const late = await post(`/api/voice/${id}/stage`, { stage: 'playing', transcript: '迟到的回答' });
  return { pass: late.http === 409 && /cancelled/.test(late.error || ''), actual: `HTTP ${late.http} ${late.error || ''}` };
});

await record('T06', '来源缺失/观测陈旧', '陈旧数据标为 stale，不冒充当前成功', async () => {
  const old = new Date(Date.now() - 3600000).toISOString();
  await post('/api/observations', obs({ source: 't06_stale', time_quality: 'wallclock', observed_at: old, note: 'synthetic' }));
  const r = await post('/api/states', { device_id: DEV, source: 't06_stale' });
  const none = await post('/api/states', { device_id: DEV, source: 't06_never' });
  return { pass: r.state.status === 'stale' && none.state.status === 'not_attempted',
    actual: `陈旧=${r.state.status} 缺失=${none.state.status}` };
});

await record('T07', 'GNSS无解/多源冲突', '无解保留证据但标失败，不判设备故障或危险', async () => {
  await post('/api/observations', obs({ source: 'gnss', value: null, status: 'no_fix', note: 'synthetic' }));
  const r = await post('/api/states', { device_id: DEV, source: 'gnss' });
  return { pass: r.state.status === 'failed' && !/故障|危险/.test(r.state.reason), actual: r.state.reason };
});

await record('T08', '主动提醒与显式偏好', '关闭提醒后不再触发；重复事件冷却', async () => {
  await post('/api/preferences/reset', {});
  const fp = 'T08-' + Date.now();
  const a = await post('/api/prompts', { device_id: DEV, event_type: 'selftest', fingerprint: fp });
  await post('/api/prompts', { device_id: DEV, event_type: 'selftest', fingerprint: fp });
  await post('/api/preferences', { key: 'reminder', value: 'off' });
  const b = await post('/api/prompts', { device_id: DEV, event_type: 'selftest', fingerprint: fp + '-new' });
  await post('/api/preferences/reset', {});
  return { pass: a.created === true && b.created === false, actual: `首次=${a.created} 关闭后=${b.created} (${b.by})` };
});

await record('T09', '关闭外网', '本地与联网能力分列，标注运行位置', async () => {
  const c = await api('/api/capabilities');
  return { pass: !!c.local?.capabilities?.length && !!c.network?.capabilities?.length,
    actual: `本地 ${c.local.capabilities.length} 项 / 联网 ${c.network.capabilities.length} 项`,
    evidence: { note: '能力表自检；实物断网需现场验证' } };
});

await record('T10', '恢复补传/队列满', '原始时间与补传时间分离，本地保存不等于远端已收', async () => {
  const e = await post('/api/network/events', { device_id: DEV, state: 'local_saved', note: 'synthetic' });
  const r = await post(`/api/network/events/${e.event.net_id}/received`, {});
  return { pass: e.event.state === 'local_saved' && r.event.state === 'received' && r.event.original_at && r.event.retry_at,
    actual: `${e.event.state} -> ${r.event.state}`, evidence: { original_at: r.event.original_at, retry_at: r.event.retry_at } };
});

await record('T11', '重复/乱序/过期命令', '重复事件去重，过期任务不复活', async () => {
  const eid = 'T11-' + Date.now();
  await post('/api/events', { event_id: eid, device_id: DEV, local_ack: true });
  const dup = await post('/api/events', { event_id: eid, device_id: DEV, local_ack: true });
  await post('/api/tasks', { device_id: DEV, action: 'sample_once', expires_at: new Date(Date.now() - 1000).toISOString() });
  const chk = await api('/api/robustness/check');
  return { pass: dup.http === 409 && chk.expired > 0, actual: `重复=${dup.http} 过期任务=${chk.expired}` };
});

await record('T12', '用户理解与任务恢复', '记录任务执行与恢复；不补造真人数据', async () => {
  const r = await post('/api/test-runs', { round: 1, participant_code: 'AUTOMATED-SELFTEST', task: '脚本自检',
    success: true, duration_ms: 1, observation: '非真人测试，不计入同伴测试样本', quote: '' });
  return { pass: !!r.run?.run_id, actual: `run=${r.run.run_id}（仅自检，不冒充真人）` };
});

const report = await api('/api/tests/report');
console.log('\n=== 报告 ===');
console.log(JSON.stringify(report.by_case, null, 2));
const pass = results.filter((r) => r.result === 'pass').length;
console.log(`\n通过 ${pass}/${results.length}。真实模型/硬件能力需单独留证。`);
process.exitCode = pass === results.length ? 0 : 2;
