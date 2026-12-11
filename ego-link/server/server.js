'use strict';

// Ego Link 完整交互后端 —— 零依赖 Node.js
// 覆盖课程 18 周：采集/任务(1-2) 事件反馈(3) 语言(4) 语音(5-6)
// 视觉(7-9) 多源状态(10-11) 偏好提醒(12) 端云(13) 离线恢复(14)
// 重复过期(15) 测试取证(16-18)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { collection, newId } = require('./store');
const L = require('./logic');

const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = Number(process.env.MAX_BODY || 2 * 1024 * 1024);
const PROMPT_COOLDOWN_MS = Number(process.env.PROMPT_COOLDOWN_MS || 60000);
const RULE_VERSION = process.env.RULE_VERSION || 'rules-v1';

const C = {
  observations: collection('observations'),
  tasks: collection('tasks'),
  events: collection('events'),
  intents: collection('intents'),
  voice: collection('voice_sessions'),
  images: collection('images'),
  inferences: collection('inferences'),
  prompts: collection('prompts'),
  states: collection('states'),
  preferences: collection('preferences'),
  network: collection('network_events'),
  tests: collection('test_records'),
  runs: collection('test_runs'),
};

function send(res, code, body, type = 'application/json; charset=utf-8') {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function devices() {
  const set = new Set();
  C.observations.all().forEach((o) => set.add(o.device_id));
  C.tasks.all().forEach((t) => set.add(t.device_id));
  return Array.from(set);
}

function serveStatic(pathname, res) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(WEB_DIR, safe);
  if (!file.startsWith(WEB_DIR)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    const ext = path.extname(file).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
    };
    send(res, 200, data, types[ext] || 'application/octet-stream');
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const m = req.method;
  if (m === 'OPTIONS') return send(res, 204, '');

  try {
    /* ========== 健康 ========== */
    if (p === '/api/health' && m === 'GET') {
      return send(res, 200, {
        ok: true, now: L.nowIso(), rule_version: RULE_VERSION,
        counts: Object.fromEntries(Object.entries(C).map(([k, v]) => [k, v.count()])),
        stale_ms: L.STALE_MS, prompt_cooldown_ms: PROMPT_COOLDOWN_MS,
      });
    }

    /* ========== 第1周：观测 ========== */
    if (p === '/api/observations' && m === 'POST') {
      const b = await readBody(req);
      const obs = L.normalizeObservation(b);
      obs.record_id = obs.record_id || newId('obs');
      if (C.observations.one((o) => o.record_id === obs.record_id)) return send(res, 409, { error: 'duplicate record_id' });
      C.observations.push(obs);
      console.log(`[obs] ${obs.device_id}/${obs.source}=${obs.value}${obs.unit} (${obs.time_quality})`);
      return send(res, 201, { ok: true, record_id: obs.record_id, received_at: obs.received_at });
    }
    if (p === '/api/observations' && m === 'GET') {
      const limit = Math.min(Number(url.searchParams.get('limit') || 50), 3000);
      const device = url.searchParams.get('device_id');
      const source = url.searchParams.get('source');
      let rows = C.observations.all().slice();
      if (device) rows = rows.filter((o) => o.device_id === device);
      if (source) rows = rows.filter((o) => o.source === source);
      return send(res, 200, { count: rows.length, items: rows.slice(-limit) });
    }
    if (p === '/api/observations/latest' && m === 'GET') {
      const map = new Map();
      for (const o of C.observations.all()) {
        const k = `${o.device_id}::${o.source}`;
        if (!map.has(k) || o.received_at > map.get(k).received_at) map.set(k, o);
      }
      const items = Array.from(map.values()).map((o) => ({ ...o, ...L.ageOf(o) }));
      return send(res, 200, { items, stale_ms: L.STALE_MS, now: L.nowIso() });
    }

    /* ========== 第2周：任务闭环 ========== */
    if (p === '/api/tasks' && m === 'POST') {
      const b = await readBody(req);
      const deviceId = String(b.device_id || '').trim();
      if (!deviceId) return send(res, 400, { error: 'device_id required' });
      const task = {
        request_id: newId('req'), device_id: deviceId,
        action: String(b.action || 'sample_once'), source: String(b.source || ''),
        created_at: L.nowIso(),
        expires_at: b.expires_at ? String(b.expires_at) : new Date(Date.now() + Number(process.env.TASK_TTL_MS || 10000)).toISOString(),
        status: 'pending', accepted_at: null, completed_at: null,
        result_record_id: null, error: null, origin: String(b.origin || 'web'),
      };
      C.tasks.push(task);
      console.log(`[task] ${task.request_id} -> ${deviceId}`);
      return send(res, 201, { ok: true, task });
    }
    if (p === '/api/tasks' && m === 'GET') {
      const device = url.searchParams.get('device_id');
      let rows = C.tasks.all().map((t) => ({ ...t, status: L.commandVerdict(t) }));
      if (device) rows = rows.filter((t) => t.device_id === device);
      return send(res, 200, { items: rows.filter((t) => t.status === 'pending'), all: rows.slice(-30) });
    }
    const taskOne = p.match(/^\/api\/tasks\/([^/]+)$/);
    if (taskOne && m === 'GET') {
      const t = C.tasks.one((x) => x.request_id === taskOne[1]);
      if (!t) return send(res, 404, { error: 'task not found' });
      return send(res, 200, { ...t, status: L.commandVerdict(t) });
    }
    const taskAck = p.match(/^\/api\/tasks\/([^/]+)\/ack$/);
    if (taskAck && m === 'POST') {
      const t = C.tasks.one((x) => x.request_id === taskAck[1]);
      if (!t) return send(res, 404, { error: 'task not found' });
      const st = L.commandVerdict(t);
      if (st === 'expired') return send(res, 409, { error: 'task expired', status: st });
      if (['completed', 'cancelled', 'failed'].includes(st)) return send(res, 409, { error: 'task closed', status: st });
      C.tasks.update((x) => x.request_id === taskAck[1], { status: 'accepted', accepted_at: L.nowIso() });
      return send(res, 200, { ok: true, request_id: taskAck[1], status: 'accepted' });
    }
    const taskCancel = p.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
    if (taskCancel && m === 'POST') {
      const t = C.tasks.one((x) => x.request_id === taskCancel[1]);
      if (!t) return send(res, 404, { error: 'task not found' });
      C.tasks.update((x) => x.request_id === taskCancel[1], { status: 'cancelled', completed_at: L.nowIso() });
      return send(res, 200, { ok: true, status: 'cancelled' });
    }
    const taskResult = p.match(/^\/api\/tasks\/([^/]+)\/result$/);
    if (taskResult && m === 'POST') {
      const t = C.tasks.one((x) => x.request_id === taskResult[1]);
      if (!t) return send(res, 404, { error: 'task not found' });
      const b = await readBody(req);
      const st = L.commandVerdict(t);
      if (st === 'expired') return send(res, 409, { error: 'result ignored: task expired' });
      if (st === 'cancelled') return send(res, 409, { error: 'result ignored: task cancelled' });
      if (st === 'completed') return send(res, 409, { error: 'task already completed' });
      if (b.error) {
        C.tasks.update((x) => x.request_id === taskResult[1], { status: 'failed', error: String(b.error).slice(0, 200), completed_at: L.nowIso() });
        return send(res, 200, { ok: true, status: 'failed' });
      }
      const obs = L.normalizeObservation({ ...(b.observation || {}), request_id: t.request_id, device_id: t.device_id });
      obs.record_id = obs.record_id || newId('obs');
      if (C.observations.one((o) => o.record_id === obs.record_id)) return send(res, 409, { error: 'duplicate record_id: not fresh' });
      if (obs.time_quality === 'wallclock' && Date.parse(obs.observed_at) < Date.parse(t.created_at) - 1000) {
        return send(res, 409, { error: 'observation predates task: not fresh' });
      }
      C.observations.push(obs);
      C.tasks.update((x) => x.request_id === taskResult[1], { status: 'completed', completed_at: L.nowIso(), result_record_id: obs.record_id });
      return send(res, 200, { ok: true, status: 'completed', observation: obs });
    }

    /* ========== 第3周：事件与物理反馈 ========== */
    if (p === '/api/events' && m === 'POST') {
      const b = await readBody(req);
      const ev = {
        event_id: String(b.event_id || newId('evt')),
        device_id: String(b.device_id || '').trim(),
        kind: String(b.kind || 'button'),
        local_ack: !!b.local_ack,
        remote_received: false,
        viewer_response: null,
        created_at: L.nowIso(),
        source_type: L.SOURCE_TYPES.has(b.source_type) ? b.source_type : 'live',
        note: String(b.note || '').slice(0, 200),
      };
      if (C.events.one((e) => e.event_id === ev.event_id)) return send(res, 409, { error: 'duplicate event_id' });
      C.events.push(ev);
      return send(res, 201, { ok: true, event: ev, hint: ev.local_ack ? '本地已确认；远端接收需单独证据' : '尚未本地确认' });
    }
    if (p === '/api/events' && m === 'GET') return send(res, 200, { items: C.events.all().slice(-50) });
    const evResp = p.match(/^\/api\/events\/([^/]+)\/response$/);
    if (evResp && m === 'POST') {
      const b = await readBody(req);
      const response = String(b.response || 'ack');
      if (!['ack', 'ignore', 'cancel', 'later'].includes(response)) return send(res, 400, { error: 'invalid response' });
      const ev = C.events.update((e) => e.event_id === evResp[1], {
        viewer_response: response, remote_received: true, responded_at: L.nowIso(),
      });
      if (!ev) return send(res, 404, { error: 'event not found' });
      return send(res, 200, { ok: true, event: ev });
    }
    const evRemote = p.match(/^\/api\/events\/([^/]+)\/received$/);
    if (evRemote && m === 'POST') {
      const ev = C.events.update((e) => e.event_id === evRemote[1], { remote_received: true, received_at: L.nowIso() });
      if (!ev) return send(res, 404, { error: 'event not found' });
      return send(res, 200, { ok: true, event: ev });
    }

    /* ========== 第4周：自然语言受限工具 ========== */
    if (p === '/api/intent' && m === 'POST') {
      const b = await readBody(req);
      const result = L.parseIntent(String(b.text || ''), devices());
      result.id = newId('int'); result.created_at = L.nowIso(); result.text = String(b.text || '');
      C.intents.push(result);
      return send(res, 200, result);
    }
    if (p === '/api/intents' && m === 'GET') return send(res, 200, { items: C.intents.all().slice(-30) });

    /* ========== 第5-6周：语音会话 ========== */
    if (p === '/api/voice/session' && m === 'POST') {
      const b = await readBody(req);
      const s = {
        session_id: newId('vs'), device_id: String(b.device_id || ''),
        audio_source: String(b.audio_source || 'device'), run_location: String(b.run_location || 'near_edge'),
        state: 'idle', transcript: null, task_id: null, asr_error: null,
        created_at: L.nowIso(), stages: [],
      };
      C.voice.push(s);
      return send(res, 201, { ok: true, session: s });
    }
    if (p === '/api/voice/session' && m === 'GET') return send(res, 200, { items: C.voice.all().slice(-20) });
    const voiceStage = p.match(/^\/api\/voice\/([^/]+)\/stage$/);
    if (voiceStage && m === 'POST') {
      const b = await readBody(req);
      const stage = String(b.stage || '');
      if (!['recording', 'asr', 'task', 'tts', 'playing', 'idle', 'clarifying'].includes(stage)) return send(res, 400, { error: 'invalid stage' });
      const s = C.voice.one((x) => x.session_id === voiceStage[1]);
      if (!s) return send(res, 404, { error: 'session not found' });
      if (s.state === 'cancelled') return send(res, 409, { error: 'session cancelled: late result ignored' });
      const patch = { state: stage, stages: [...(s.stages || []), { stage, at: L.nowIso(), detail: b.detail || null }] };
      if (b.transcript !== undefined) patch.transcript = String(b.transcript);
      if (b.error) patch.asr_error = String(b.error);
      if (b.task_id) patch.task_id = b.task_id;
      C.voice.update((x) => x.session_id === voiceStage[1], patch);
      return send(res, 200, { ok: true, state: stage });
    }
    const voiceCancel = p.match(/^\/api\/voice\/([^/]+)\/cancel$/);
    if (voiceCancel && m === 'POST') {
      const s = C.voice.update((x) => x.session_id === voiceCancel[1], { state: 'cancelled', cancelled_at: L.nowIso() });
      if (!s) return send(res, 404, { error: 'session not found' });
      if (s.task_id) C.tasks.update((x) => x.request_id === s.task_id, { status: 'cancelled', completed_at: L.nowIso() });
      return send(res, 200, { ok: true, state: 'cancelled', note: '迟到结果将被隔离，不重新播报或触发动作' });
    }
    const voiceOne = p.match(/^\/api\/voice\/([^/]+)$/);
    if (voiceOne && m === 'GET') {
      const s = C.voice.one((x) => x.session_id === voiceOne[1]);
      return s ? send(res, 200, s) : send(res, 404, { error: 'session not found' });
    }

    /* ========== 第7-9周：图像/推理/主动询问 ========== */
    if (p === '/api/images' && m === 'POST') {
      const b = await readBody(req);
      const img = {
        image_id: newId('img'), device_id: String(b.device_id || '').trim(), request_id: b.request_id || null,
        status: ['capturing', 'ok', 'blocked', 'failed'].includes(b.status) ? b.status : 'ok',
        reason: String(b.reason || '').slice(0, 200),
        captured_at: b.captured_at ? String(b.captured_at) : null,
        time_quality: b.time_quality || 'relative',
        source_type: L.SOURCE_TYPES.has(b.source_type) ? b.source_type : 'live',
        run_location: String(b.run_location || 'device'), meta: b.meta || null, created_at: L.nowIso(),
      };
      if (img.status === 'ok' && !img.captured_at) img.captured_at = L.nowIso();
      C.images.push(img);
      return send(res, 201, { ok: true, image: img });
    }
    if (p === '/api/images' && m === 'GET') return send(res, 200, { items: C.images.all().slice(-30) });
    const imgOne = p.match(/^\/api\/images\/([^/]+)$/);
    if (imgOne && m === 'GET') {
      const img = C.images.one((x) => x.image_id === imgOne[1]);
      return img ? send(res, 200, img) : send(res, 404, { error: 'image not found' });
    }
    if (p === '/api/inferences' && m === 'POST') {
      const b = await readBody(req);
      const inf = {
        inference_id: newId('inf'), image_id: String(b.image_id || ''),
        label: String(b.label || 'unknown'),
        score: Number.isFinite(Number(b.score)) ? Number(b.score) : null,
        score_type: String(b.score_type || 'unspecified'),
        model_version: String(b.model_version || 'unspecified'),
        run_location: String(b.run_location || 'target_device'),
        status: ['ok', 'rejected', 'unknown'].includes(b.status) ? b.status : 'ok',
        source_type: L.SOURCE_TYPES.has(b.source_type) ? b.source_type : 'live',
        created_at: L.nowIso(), corrected_label: null, correction_note: null,
      };
      if (!C.images.one((x) => x.image_id === inf.image_id)) return send(res, 400, { error: 'image_id not found' });
      C.inferences.push(inf);
      return send(res, 201, { ok: true, inference: inf, feedback: L.inferenceFeedback(inf) });
    }
    if (p === '/api/inferences' && m === 'GET') {
      return send(res, 200, { items: C.inferences.all().slice(-30).map((i) => ({ ...i, feedback: L.inferenceFeedback(i) })) });
    }
    const infCorrect = p.match(/^\/api\/inferences\/([^/]+)\/correct$/);
    if (infCorrect && m === 'POST') {
      const b = await readBody(req);
      const inf = C.inferences.update((x) => x.inference_id === infCorrect[1], {
        corrected_label: String(b.label || ''), correction_note: String(b.note || '').slice(0, 200), corrected_at: L.nowIso(),
      });
      if (!inf) return send(res, 404, { error: 'inference not found' });
      return send(res, 200, { ok: true, inference: inf, feedback: L.inferenceFeedback(inf) });
    }
    if (p === '/api/prompts' && m === 'POST') {
      const b = await readBody(req);
      const fingerprint = String(b.fingerprint || `${b.device_id || ''}:${b.event_type || ''}:${b.image_id || ''}`);
      const decision = L.shouldPrompt({ fingerprint, fingerprints: C.prompts.all(), preferences: C.preferences.all(), cooldownMs: PROMPT_COOLDOWN_MS });
      if (!decision.allow) return send(res, 200, { ok: true, created: false, ...decision });
      const prompt = {
        prompt_id: newId('prm'), device_id: String(b.device_id || ''),
        event_type: String(b.event_type || 'image_unusable'), image_id: b.image_id || null,
        fingerprint, text: String(b.text || '画面无法使用，是否重拍？'),
        state: 'pending', response: null, created_at: L.nowIso(), rule_version: RULE_VERSION,
      };
      C.prompts.push(prompt);
      return send(res, 201, { ok: true, created: true, prompt, ...decision });
    }
    if (p === '/api/prompts' && m === 'GET') return send(res, 200, { items: C.prompts.all().slice(-30) });
    const promptResp = p.match(/^\/api\/prompts\/([^/]+)\/respond$/);
    if (promptResp && m === 'POST') {
      const b = await readBody(req);
      const response = String(b.response || 'ignore');
      if (!['retake', 'ignore', 'later', 'confirm'].includes(response)) return send(res, 400, { error: 'invalid response' });
      const pr = C.prompts.update((x) => x.prompt_id === promptResp[1], { state: 'answered', response, responded_at: L.nowIso() });
      if (!pr) return send(res, 404, { error: 'prompt not found' });
      return send(res, 200, { ok: true, prompt: pr, note: response === 'ignore' ? '已记录拒绝，冷却期内不再打扰' : '已记录选择' });
    }

    /* ========== 第10-11周：多源状态与上下文 ========== */
    if (p === '/api/states' && m === 'POST') {
      const b = await readBody(req);
      const deviceId = String(b.device_id || '').trim();
      const source = String(b.source || '').trim();
      if (!deviceId || !source) return send(res, 400, { error: 'device_id and source required' });
      const verdict = L.statusOfSource(C.observations.find((o) => o.device_id === deviceId && o.source === source));
      const st = {
        state_id: newId('st'), device_id: deviceId, source,
        status: verdict.status, value: verdict.value, reason: verdict.reason,
        age_ms: verdict.age_ms || null, based_on: verdict.based_on || null,
        record_id: verdict.record ? verdict.record.record_id : null,
        rule_version: RULE_VERSION, created_at: L.nowIso(),
      };
      C.states.push(st);
      return send(res, 201, { ok: true, state: st });
    }
    if (p === '/api/states' && m === 'GET') return send(res, 200, { items: C.states.all().slice(-50) });
    if (p === '/api/context' && m === 'GET') {
      const device = url.searchParams.get('device_id');
      return send(res, 200, L.buildContext(
        device ? C.observations.find((o) => o.device_id === device) : C.observations.all(),
        device ? C.states.find((s) => s.device_id === device) : C.states.all(),
        C.preferences.all(), RULE_VERSION
      ));
    }

    /* ========== 第12周：偏好 ========== */
    if (p === '/api/preferences' && m === 'GET') return send(res, 200, { items: C.preferences.all(), rule_version: RULE_VERSION });
    if (p === '/api/preferences' && m === 'POST') {
      const b = await readBody(req);
      const pref = {
        pref_id: newId('pref'), key: String(b.key || 'reminder'), value: String(b.value || 'off'),
        scope: String(b.scope || 'session'), reason: String(b.reason || '').slice(0, 200),
        rule_version: RULE_VERSION, created_at: L.nowIso(),
      };
      C.preferences.push(pref);
      return send(res, 201, { ok: true, preference: pref, note: '显式规则调整，非在线学习' });
    }
    if (p === '/api/preferences/reset' && m === 'POST') {
      C.preferences.push({ pref_id: newId('pref'), key: 'reminder', value: 'default', scope: 'session', reason: '用户恢复默认', rule_version: RULE_VERSION, created_at: L.nowIso() });
      return send(res, 200, { ok: true, status: 'reset' });
    }

    /* ========== 第13-14周：端云与网络 ========== */
    if (p === '/api/network/events' && m === 'POST') {
      const b = await readBody(req);
      const state = ['local_saved', 'pending', 'received', 'failed'].includes(b.state) ? b.state : 'pending';
      const ev = {
        net_id: newId('net'), device_id: String(b.device_id || ''), message_id: String(b.message_id || newId('msg')),
        state, original_at: b.original_at ? String(b.original_at) : L.nowIso(), retry_at: null,
        note: String(b.note || '').slice(0, 200), created_at: L.nowIso(),
        source_type: L.SOURCE_TYPES.has(b.source_type) ? b.source_type : 'live',
      };
      C.network.push(ev);
      return send(res, 201, { ok: true, event: ev, hint: state === 'local_saved' ? '本地已存，远端未收，不得显示已送达' : undefined });
    }
    if (p === '/api/network/events' && m === 'GET') return send(res, 200, { items: C.network.all().slice(-50) });
    const netRetry = p.match(/^\/api\/network\/events\/([^/]+)\/received$/);
    if (netRetry && m === 'POST') {
      const ev = C.network.update((x) => x.net_id === netRetry[1], { state: 'received', retry_at: L.nowIso() });
      if (!ev) return send(res, 404, { error: 'event not found' });
      return send(res, 200, { ok: true, event: ev, note: '保留原始时间，补传时间单独记录' });
    }
    if (p === '/api/capabilities' && m === 'GET') {
      return send(res, 200, {
        now: L.nowIso(),
        local: { status: 'available', capabilities: ['按键本地确认', '实体反馈', '离线缓存', '周期采集'], run_location: 'device' },
        network: { status: 'available', capabilities: ['语言增强', '视觉模型服务', '历史查询'], run_location: 'server' },
        note: '关闭外网后仅 local 能力可用；仅在电脑运行的推理标为 near_edge 而非 target_device',
      });
    }

    /* ========== 第15周：鲁棒性 ========== */
    if (p === '/api/robustness/check' && m === 'GET') {
      const tasks = C.tasks.all().map((t) => ({ request_id: t.request_id, status: L.commandVerdict(t) }));
      const events = C.events.all();
      const dup = events.length - new Set(events.map((e) => e.event_id)).size;
      return send(res, 200, {
        tasks, cancelled: tasks.filter((t) => t.status === 'cancelled').length,
        expired: tasks.filter((t) => t.status === 'expired').length, duplicate_events: dup,
        note: '过期/取消任务不得复活；补传观测可作历史，过期控制命令不得执行',
      });
    }

    /* ========== 第16-18周：测试取证 ========== */
    if (p === '/api/tests' && m === 'POST') {
      const b = await readBody(req);
      const rec = {
        record_id: newId('tr'), case_id: String(b.case_id || ''), version: String(b.version || 'v1'),
        run: String(b.run || 'r1'), input: b.input || null, expected: String(b.expected || ''),
        actual: String(b.actual || ''), result: ['pass', 'fail', 'partial', 'not_verified'].includes(b.result) ? b.result : 'not_verified',
        run_location: String(b.run_location || 'local'), evidence: b.evidence || null, created_at: L.nowIso(),
      };
      C.tests.push(rec);
      return send(res, 201, { ok: true, record: rec });
    }
    if (p === '/api/tests' && m === 'GET') return send(res, 200, { items: C.tests.all() });
    if (p === '/api/tests/report' && m === 'GET') {
      const rows = C.tests.all();
      const byCase = {};
      for (const r of rows) {
        byCase[r.case_id] = byCase[r.case_id] || { case_id: r.case_id, pass: 0, fail: 0, partial: 0, not_verified: 0 };
        byCase[r.case_id][r.result] = (byCase[r.case_id][r.result] || 0) + 1;
      }
      return send(res, 200, {
        generated_at: L.nowIso(), rule_version: RULE_VERSION, total: rows.length, by_case: Object.values(byCase),
        honest_note: '仅统计实际执行记录；未验证项不得计为通过。真实模型/硬件能力须单独留证。',
      });
    }
    if (p === '/api/test-runs' && m === 'POST') {
      const b = await readBody(req);
      const run = {
        run_id: newId('run'), round: Number(b.round || 1), version: String(b.version || 'v1'),
        participant_code: String(b.participant_code || ''), task: String(b.task || ''), success: !!b.success,
        duration_ms: Number(b.duration_ms || 0) || null, help_count: Number(b.help_count || 0) || 0,
        observation: String(b.observation || '').slice(0, 300), quote: String(b.quote || '').slice(0, 200), created_at: L.nowIso(),
      };
      C.runs.push(run);
      return send(res, 201, { ok: true, run });
    }
    if (p === '/api/test-runs' && m === 'GET') return send(res, 200, { items: C.runs.all() });

    if (m === 'GET') return serveStatic(p, res);
    return send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error('[error]', err.stack || err.message);
    return send(res, 400, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ego Link server on http://${HOST}:${PORT}`);
  console.log('rule_version=' + RULE_VERSION);
});
