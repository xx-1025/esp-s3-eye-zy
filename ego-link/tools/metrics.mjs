#!/usr/bin/env node
/**
 * 从原始测试记录计算课程口径指标（第九节）。
 * 只统计真实落盘数据；没有的字段（响应时间、真人同伴样本）明确标为 not_measured，不编造。
 *
 * 用法：node tools/metrics.mjs [dataDir]
 */
import fs from 'node:fs';
import path from 'node:path';

const dataDir = process.argv[2] || path.join(process.cwd(), 'server', 'data');
const read = (name) => {
  const p = path.join(dataDir, name);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : [];
};

const records = read('test_records.json');
const runs = read('test_runs.json');

const byCase = new Map();
for (const r of records) {
  const c = byCase.get(r.case_id) || { case_id: r.case_id, pass: 0, fail: 0, runs: new Set() };
  c[r.result === 'pass' ? 'pass' : 'fail'] += 1;
  c.runs.add(r.run);
  byCase.set(r.case_id, c);
}

const byRun = new Map();
for (const r of records) {
  const b = byRun.get(r.run) || { run: r.run, pass: 0, fail: 0, first: r.created_at, last: r.created_at };
  b[r.result === 'pass' ? 'pass' : 'fail'] += 1;
  b.first = r.created_at < b.first ? r.created_at : b.first;
  b.last = r.created_at > b.last ? r.created_at : b.last;
  byRun.set(r.run, b);
}

const pass = records.filter((r) => r.result === 'pass').length;
const fail = records.length - pass;
const humanRuns = runs.filter((r) => r.participant_code !== 'AUTOMATED-SELFTEST');
const durationRuns = runs.filter((r) => typeof r.duration_ms === 'number' && r.duration_ms > 1);

const report = {
  generated_at: new Date().toISOString(),
  source: { records: 'test_records.json', runs: 'test_runs.json' },
  // 任务完成率：测试用例通过次数 / 实际尝试次数（保留失败）
  task_completion: {
    attempts: records.length,
    passed: pass,
    failed: fail,
    rate: records.length ? Number((pass / records.length).toFixed(4)) : null,
    note: '自动化用例口径；不含真人任务测试',
  },
  by_case: [...byCase.values()]
    .map(({ case_id, pass: p, fail: f, runs: s }) => ({
      case_id,
      pass: p,
      fail: f,
      distinct_runs: s.size,
      rate: Number((p / (p + f)).toFixed(4)),
    }))
    .sort((a, b) => a.case_id.localeCompare(b.case_id)),
  by_run: [...byRun.values()].map(({ run, pass: p, fail: f, first, last }) => ({
    run, pass: p, fail: f, first, last,
  })),
  response_time: {
    status: 'not_measured',
    note: '原始记录无「输入结束→首次反馈 / 完成 / 取消→停止」时间戳；按课程口径不填示范值，需用同一时钟实测后补录',
  },
  user_testing: {
    rounds: [...new Set(runs.map((r) => r.round))],
    human_participants: humanRuns.length,
    automated_selfcheck_runs: runs.length - humanRuns.length,
    status: humanRuns.length ? 'recorded' : 'not_measured',
    note: '3–5 名自愿成年同伴的第9/16周两轮测试需现场记录；AUTOMATED-SELFTEST 不计入同伴样本',
  },
  false_trigger_and_repeat_prompt: {
    status: 'not_measured',
    note: '需在固定事件序列上统计误触发、漏触发与重复提醒次数，包含运行时长与序列说明',
  },
  before_after_comparison: {
    status: 'not_measured',
    note: '第9周与第16周同类任务的版本与条件对照；T08 修复前后保留原始失败记录 1 条，见 by_case.T08',
  },
  valid_duration_samples: durationRuns.length,
};

console.log(JSON.stringify(report, null, 2));
