'use strict';

// 业务规则层：与 HTTP 解耦，便于单测和诚实标注「规则触发」而非模型推断。

const STALE_MS = Number(process.env.STALE_MS || 15000);
const SOURCE_TYPES = new Set(['live', 'replay', 'synthetic']);
const OBS_STATUS = new Set(['ok', 'failed', 'stale', 'no_fix', 'not_attempted']);

function nowIso() { return new Date().toISOString(); }

function normalizeObservation(input, receivedAt = nowIso()) {
  if (!input || typeof input !== 'object') throw new Error('observation must be an object');
  const deviceId = String(input.device_id || '').trim();
  const source = String(input.source || '').trim();
  if (!deviceId || !source) throw new Error('device_id and source are required');

  const observedAt = input.observed_at != null ? String(input.observed_at) : null;
  let timeQuality = String(input.time_quality || '').trim();
  if (!timeQuality) timeQuality = observedAt ? 'unspecified' : 'missing';
  if (!['wallclock', 'relative', 'unspecified', 'missing'].includes(timeQuality)) timeQuality = 'unspecified';

  let value = input.value;
  if (typeof value === 'string') {
    const num = Number(value);
    value = Number.isFinite(num) ? num : value;
  }
  if (value === undefined || value === null) value = null;

  return {
    record_id: String(input.record_id || ''),
    device_id: deviceId,
    source,
    value,
    unit: String(input.unit || '').trim(),
    status: OBS_STATUS.has(input.status) ? input.status : 'ok',
    observed_at: observedAt,
    time_quality: timeQuality,
    uptime_ms: Number.isFinite(input.uptime_ms) ? Number(input.uptime_ms) : null,
    received_at: receivedAt,
    source_type: SOURCE_TYPES.has(input.source_type) ? input.source_type : 'live',
    note: input.note ? String(input.note).slice(0, 200) : '',
    request_id: input.request_id ? String(input.request_id) : null,
    // 第10周：采集状态与来源年龄
    collection_status: ['not_attempted', 'failed', 'success', 'stale'].includes(input.collection_status)
      ? input.collection_status : 'success',
    run_location: String(input.run_location || 'device').slice(0, 40),
  };
}

function ageOf(obs, now = Date.now()) {
  const base = obs.time_quality === 'wallclock' && obs.observed_at
    ? Date.parse(obs.observed_at) : Date.parse(obs.received_at);
  if (!Number.isFinite(base)) return { age_ms: null, stale: true, based_on: 'unknown' };
  const age = Math.max(0, now - base);
  return { age_ms: age, stale: age > STALE_MS, based_on: obs.time_quality === 'wallclock' ? 'observed_at' : 'received_at' };
}

function statusOfSource(rows) {
  // 第10周：区分未尝试 / 失败 / 成功 / 陈旧，不把旧值当当前成功
  if (!rows.length) return { status: 'not_attempted', value: null, reason: '该来源尚无观测记录' };
  const byTime = rows.slice().sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
  const latest = byTime[0];
  if (latest.status === 'failed' || latest.collection_status === 'failed' || latest.status === 'no_fix') {
    return { status: 'failed', value: latest.value, reason: '最近一次采集失败或无有效解', record: latest };
  }
  const a = ageOf(latest);
  if (a.stale) return { status: 'stale', value: latest.value, reason: '数据已过期', record: latest, ...a };
  return { status: 'success', value: latest.value, reason: '最近一次采集成功', record: latest, ...a };
}

// 第4周：自然语言 -> 受限工具调用（规则实现，明确标注 rule_based）
// 不生成坐标、不假装设备完成；含糊时要求澄清。
function parseIntent(text, devices) {
  const t = String(text || '').trim();
  if (!t) return { ok: false, error: '空输入', mode: 'rule_based' };

  const wantsImage = /图像|拍照|看一看|看环境|画面|摄像头|重拍/.test(t);
  const wantsSample = /重新采集|再采集|采集一次|测一次|重新测|新数据/.test(t);
  const wantsQuery = /上次|最近|当前|现在|查询|查看|读一下|数据是多少/.test(t);
  const wantsStop = /停止|取消|别播|不要了|停/.test(t);
  const wantsRemindOff = /不用提醒|别提醒|关闭提醒|不要提醒/.test(t);
  const wantsReset = /恢复默认|重置/.test(t);

  let deviceId = null;
  if (devices && devices.length) {
    for (const d of devices) {
      if (t.toLowerCase().includes(String(d).toLowerCase())) { deviceId = d; break; }
    }
  }

  if (wantsStop) return { ok: true, intent: 'stop', tool: 'voice.cancel', args: {}, need_clarification: false, mode: 'rule_based', reply: '已请求停止当前任务。' };
  if (wantsReset) return { ok: true, intent: 'reset_preferences', tool: 'preferences.reset', args: {}, need_clarification: false, mode: 'rule_based', reply: '将恢复默认设置。' };
  if (wantsRemindOff) return { ok: true, intent: 'disable_reminder', tool: 'preferences.set', args: { key: 'reminder', value: 'off' }, need_clarification: false, mode: 'rule_based', reply: '将关闭本轮提醒，可随时恢复默认。' };

  if (wantsImage && wantsSample) {
    return { ok: true, intent: 'capture_image', tool: 'image.capture', args: { device_id: deviceId }, need_clarification: !deviceId && devices.length !== 1,
      mode: 'rule_based', reply: deviceId ? '将请求设备拍摄一张环境图像。' : '请指定要拍摄的设备。' };
  }
  if (wantsImage) {
    return { ok: true, intent: 'query_image', tool: 'image.latest', args: { device_id: deviceId }, need_clarification: false,
      mode: 'rule_based', reply: '将查询最近一次成功采集的图像及其时间。' };
  }
  if (wantsSample) {
    return { ok: true, intent: 'request_sample', tool: 'task.create', args: { device_id: deviceId, action: 'sample_once' },
      need_clarification: !deviceId && devices.length !== 1, mode: 'rule_based',
      reply: deviceId ? '将向设备下发一次新采集任务，等待真实回执。' : '请指定要采集的设备。' };
  }
  if (wantsQuery) {
    return { ok: true, intent: 'query_latest', tool: 'observation.latest', args: { device_id: deviceId },
      need_clarification: !deviceId && devices.length !== 1, mode: 'rule_based',
      reply: deviceId ? '将读取已存记录，保留原采集时间。' : '请指定要查询的设备。' };
  }
  return { ok: false, intent: 'unknown', tool: null, args: {}, need_clarification: true, mode: 'rule_based',
    reply: '这句话我无法映射到已授权的查询或采集工具。你可以说「查看上次数据」或「重新采集一次」。' };
}

// 第8周：模型结果 -> 可理解反馈。分数不写成现实正确率。
function inferenceFeedback(inf) {
  if (!inf) return { level: 'unknown', text: '尚无视觉推理结果', can_retry: false };
  const score = Number(inf.score);
  const hasScore = Number.isFinite(score);
  const low = inf.status === 'rejected' || (hasScore && score < Number(process.env.SCORE_LOW || 0.45));
  const unknown = inf.status === 'unknown' || /unknown|unknown|未知|无法识别/i.test(String(inf.label || ''));
  const corrected = !!inf.corrected_label;

  if (corrected) return { level: 'corrected', text: `已按你的纠正记录为「${inf.corrected_label}」`, can_retry: false };
  if (unknown) return { level: 'unknown', text: '模型无法确认画面内容，请补充信息或重新采集', can_retry: true };
  if (low) return { level: 'low', text: '画面质量或置信度不足，结果仅供参考；可重新采集或人工纠正', can_retry: true };
  const st = String(inf.score_type || 'unspecified');
  return {
    level: 'ok',
    text: `模型给出标签「${inf.label}」${hasScore ? `，${st === 'confidence' ? '置信度' : '模型分数'} ${score.toFixed(2)}` : ''}`,
    can_retry: true,
    caveat: '模型分数不等于现实正确率；类别不代表精确位置或安全判断',
  };
}

// 第9/12周：主动提醒去重与冷却，尊重用户显式偏好
function shouldPrompt({ fingerprints, fingerprint, preferences, cooldownMs, now = Date.now() }) {
  // 偏好按时间追加，取最新一条该 key 的记录（reset 会写入 default）
  const pref = preferences.slice().reverse().find((p) => p.key === 'reminder');
  if (pref && pref.value === 'off') return { allow: false, reason: '用户已关闭本轮提醒', by: 'preference' };
  const recent = fingerprints.find((f) => f.fingerprint === fingerprint);
  if (recent) {
    const age = now - Date.parse(recent.created_at);
    if (age < (cooldownMs || 60000)) return { allow: false, reason: '冷却期内，同一事件不重复提醒', by: 'cooldown', age_ms: age };
  }
  return { allow: true, reason: '满足触发条件', by: 'rule' };
}

// 第11周：三层上下文（原始观测 / 派生状态 / 决策），证据可追溯
function buildContext(observations, states, preferences, ruleVersion) {
  const evidence = observations.slice(-8).map((o) => ({
    source: o.source, record_id: o.record_id, value: o.value, unit: o.unit,
    observed_at: o.observed_at, time_quality: o.time_quality,
    source_type: o.source_type, age: ageOf(o),
  }));
  const derived = states.slice(-6).map((s) => ({ key: s.key, status: s.status, value: s.value, rule_version: s.rule_version }));
  const rules = preferences.slice(-6).map((p) => ({ key: p.key, value: p.value, scope: p.scope, rule_version: p.rule_version }));
  const uncertain = derived.filter((d) => d.status !== 'success');
  return {
    evidence,
    derived,
    rules,
    rule_version: ruleVersion,
    known: derived.filter((d) => d.status === 'success'),
    pending: uncertain.map((d) => ({ key: d.key, need: '请确认或重新采集', because: d.status })),
    disclaimer: '模型推断与观测分别标注；摄像头遮挡不等于危险，陈旧坐标不等于当前位置',
  };
}

// 第15周：命令有效期与去重
function commandVerdict(task, now = Date.now()) {
  if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') return task.status;
  const expires = task.expires_at ? Date.parse(task.expires_at) : Date.parse(task.created_at) + Number(process.env.TASK_TTL_MS || 10000);
  if (now > expires) return 'expired';
  return task.status === 'accepted' ? 'accepted' : 'pending';
}

module.exports = {
  STALE_MS, SOURCE_TYPES, OBS_STATUS, nowIso,
  normalizeObservation, ageOf, statusOfSource, parseIntent,
  inferenceFeedback, shouldPrompt, buildContext, commandVerdict,
};
