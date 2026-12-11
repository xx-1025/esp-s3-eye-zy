/**
 * 零依赖无头浏览器冒烟测试模板（CDP）
 *
 * 用法：把 BASE 改成你的本地站点，把"场景区"换成你要验的东西，然后：
 *   node cdp-smoke.mjs
 *
 * 依赖：Node 18+（fetch）、Node 22+（全局 WebSocket）、本机 Chrome/Edge。
 * 输出：当前目录下的 PNG 截图 + 控制台 PASS/FAIL 汇总。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

delete process.env.HTTP_PROXY; delete process.env.HTTPS_PROXY;
delete process.env.http_proxy; delete process.env.https_proxy;
process.env.NO_PROXY = '*';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const PORT = Number(process.env.CDP_PORT || 9222);
const OUT = process.env.OUT || process.cwd();

function findBrowser() {
  const cands = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  throw new Error('找不到 Chrome/Edge，可用 AGENT_BROWSER_EXECUTABLE_PATH 指定');
}
const BROWSER = process.env.AGENT_BROWSER_EXECUTABLE_PATH || findBrowser();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-smoke-'));
const child = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--hide-scrollbars', '--mute-audio',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, BASE + '/',
], { stdio: 'ignore' });

let ws, msgId = 0;
const pending = new Map();
const results = [];
const errors = [];

function send(method, params) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params: params || {} }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expr, awaitPromise = true) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
  return r.result ? r.result.value : undefined;
}
async function shot(file) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64'));
}
async function setViewport(width, height, mobile) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: mobile === undefined ? width < 700 : mobile });
}
function check(name, ok, extra) {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  -> ' + extra : ''));
}
async function waitJson(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (e) { /* not ready */ }
    await sleep(250);
  }
  throw new Error('devtools 未就绪: ' + url);
}

try {
  const list = await waitJson(`http://127.0.0.1:${PORT}/json/list`);
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('没有 page target');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails));
    // 预期内的噪音在这里过滤，否则"无异常"这条断言永远红
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      const t = m.params.entry.text || '';
      if (/status of 40[134]/.test(t)) return;
      errors.push(t);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.navigate', { url: BASE + '/' });
  await sleep(1500);

  /* ---------------- 场景区 ---------------- */
  check('页面加载', await evaluate("!!document.body"));
  check('标题正确', await evaluate("document.querySelector('h1').textContent.includes('Ego Link')"));
  check('六个标签页', await evaluate("document.querySelectorAll('.tab').length === 6"), await evaluate("document.querySelectorAll('.tab').length"));
  check('连接在线', await evaluate("document.querySelector('#conn').classList.contains('online')"));
  check('数据视图默认可见', await evaluate("document.querySelector('#view-data').classList.contains('active')"));
  await shot('shot-full-data.png');

  // 逐个切标签，确认视图渲染
  for (const tab of ['feedback','voice','vision','state','tests']) {
    await evaluate(`document.querySelector('.tab[data-tab="${tab}"]').click()`);
    await sleep(250);
    check(`视图 ${tab} 可见`, await evaluate(`document.querySelector('#view-${tab}').classList.contains('active')`));
  }
  await shot('shot-full-tests.png');

  // 事件反馈交互
  await evaluate("document.querySelector('.tab[data-tab=\"feedback\"]').click()");
  await sleep(200);
  await evaluate("document.querySelector('#evtBtn').click()");
  await sleep(600);
  check('事件触发后有记录', await evaluate("document.querySelectorAll('#evtList .item').length > 0"), await evaluate("document.querySelectorAll('#evtList .item').length"));

  // 语言意图
  await evaluate("document.querySelector('.tab[data-tab=\"voice\"]').click()");
  await sleep(200);
  await evaluate("document.querySelector('#intentText').value='重新采集一次'; document.querySelector('#intentBtn').click()");
  await sleep(600);
  check('意图解析返回工具', await evaluate("document.querySelector('#intentResult').textContent.includes('task.create')"));

  // 语音会话
  await evaluate("document.querySelector('#voiceStart').click()");
  await sleep(600);
  check('语音会话已创建', await evaluate("document.querySelector('#voiceState').textContent.includes('vs_')"));

  // 桌面无横向溢出
  check('桌面无横向溢出', await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2"));

  await setViewport(390, 780, false);
  await sleep(400);
  check('移动端无横向溢出', await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2"), await evaluate("document.documentElement.scrollWidth + '/' + document.documentElement.clientWidth"));
  await shot('shot-full-mobile.png');
  /* -------------------------------------------------- */

  check('无未捕获异常', errors.length === 0, errors.slice(0, 2).join(' | '));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n==== 汇总: ${results.length - failed}/${results.length} 通过 ====`);
  if (failed) process.exitCode = 2;
} catch (e) {
  console.error('TEST ERROR:', e.message);
  process.exitCode = 1;
} finally {
  try { if (ws) ws.close(); } catch (e) {}
  child.kill();
  await sleep(300);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
}
