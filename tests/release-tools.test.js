import test from 'node:test';
import assert from 'node:assert/strict';
import { attribute, layoutWindows, classify } from '../lab/release/stages.js';
import { judgeFunctional, judgeStages, comparability } from '../lab/release/verdict.js';
import { compareProfiles } from '../lab/release/compare.js';
import { seedBook, fingerprint, ledgerFingerprint, inputFingerprint } from '../lab/release/fixtures.js';
import { openBook } from '../logbook/database.js';
import { conditions, conditionFingerprint } from '../lab/release/conditions.js';

const marks = [
  { name: 'page:start', time: 0 },
  { name: 'nav:home', time: 60 },
  { name: 'record:options', time: 100 },
  { name: 'nav:dispatch', time: 120 },
  { name: 'dispatch:ready', time: 200 },
  { name: 'dispatch:reloaded', time: 300 },
  { name: 'nav:ledger', time: 320 },
  { name: 'ledger:fillable', time: 400 },
  { name: 'ledger:watered', time: 500 },
  { name: 'nav:trace', time: 520 },
  { name: 'trace:ready', time: 600 },
];

function resource(name, startTime, responseEnd, transfer, encoded = transfer) {
  return {
    name: 'http://local.test' + name, startTime, responseEnd,
    transferSize: transfer, encodedBodySize: encoded, decodedBodySize: encoded,
    initiatorType: name.startsWith('/assets') ? 'script' : 'fetch',
  };
}

function collection(extra = {}) {
  return {
    marks,
    resources: extra.resources ?? [],
    calls: extra.calls ?? [],
    cdp: extra.cdp ?? [],
    shifts: extra.shifts ?? [],
  };
}

test('资源按响应完成时刻归入窗口，脚本与接口分别统计传输', () => {
  const col = collection({
    resources: [
      // 文档与入口块在目录出现前完成，归冷启动窗口。
      resource('/assets/entry.js', 2, 50, 4000),
      // 目录之后、可选单之前完成，归“目录到可选单”预算窗口。
      resource('/assets/record.js', 70, 90, 6000),
      resource('/api/overview', 70, 90, 2000),
      resource('/assets/dispatch.js', 130, 180, 3000),
      resource('/api/plan?station=west', 140, 190, 900),
    ],
  });
  const result = attribute(col);
  const cold = result.stages.find((s) => s.stage === 'cold-start');
  assert.equal(cold.scripts.transfer, 4000);
  const first = result.stages.find((s) => s.stage === 'catalog-to-options');
  assert.equal(first.scripts.transfer, 6000);
  assert.equal(first.api.transfer, 2000);
  assert.equal(first.scripts.requests, 1);
  assert.deepEqual(first.api.paths, ['/api/overview']);
  const dispatch = result.stages.find((s) => s.stage === 'dispatch-preview');
  assert.equal(dispatch.scripts.transfer, 3000);
  assert.equal(dispatch.api.transfer, 900);
});

test('跨越两个操作的请求不进任一窗口预算，单独列入 crossStage', () => {
  const col = collection({
    resources: [
      // 在 dispatch:ready(200) 之后、dispatch:reloaded(300) 之前发出。
      resource('/assets/ledger.js', 280, 360, 6100),
      resource('/api/orders', 330, 380, 700),
    ],
  });
  const result = attribute(col);
  const ledger = result.stages.find((s) => s.stage === 'ledger-to-fillable');
  assert.equal(ledger.crossStage.length, 1);
  assert.equal(ledger.crossStage[0].path, '/assets/ledger.js');
  // 请求在 dispatch:ready(200) 之后、dispatch:reloaded(300) 之前发出。
  assert.equal(ledger.crossStage[0].startStage, 'dispatch:ready');
  assert.equal(ledger.crossStage[0].endStage, 'nav:ledger');
  // 跨阶段的脚本不计入窗口预算。
  assert.equal(ledger.scripts.transfer, 0);
  assert.equal(ledger.api.transfer, 700);
});

test('跨阶段写请求的 resource timing 与 fetch 调用合并为一行并保留办理号', () => {
  const col = collection({
    resources: [
      resource('/api/write/issue', 250, 360, 700, 600),
    ],
    calls: [{
      callId: 'c1', method: 'POST', url: 'http://local.test/api/write/issue',
      startedAt: 250, endedAt: 360, ok: true, status: 201,
      requestBody: { request: 'field-cross', data: {} }, body: { value: { id: 1 } },
    }],
  });
  const result = attribute(col);
  // 同一次写操作不得因 timing 行与 fetch 行而重复。
  const issueRows = result.requests.filter((r) => r.path === '/api/write/issue');
  assert.equal(issueRows.length, 1);
  assert.equal(issueRows[0].method, 'POST');
  assert.equal(issueRows[0].requestBody.request, 'field-cross');
  const ledger = result.stages.find((s) => s.stage === 'ledger-to-fillable');
  assert.equal(ledger.crossStage.length, 1);
  assert.equal(ledger.crossStage[0].transferSize, 700);
  assert.equal(ledger.api.transfer, 0);
});

test('被路由中断、没有 resource timing 的写调用仍作为证据行保留', () => {
  const col = collection({
    calls: [{
      callId: 'c9', method: 'POST', url: 'http://local.test/api/write/issue',
      startedAt: 210, endedAt: 250, status: null, ok: null,
      failed: 'TypeError', requestBody: { request: 'field-abc', data: {} }, body: null,
    }],
  });
  const result = attribute(col);
  const row = result.requests.find((r) => r.callId === 'c9');
  assert.ok(row);
  assert.equal(row.path, '/api/write/issue');
  assert.equal(row.failed, 'TypeError');
  assert.equal(row.requestBody.request, 'field-abc');
});

test('预算判断区分“办理齐全但超预算”和“预算内但办理未确认”', () => {
  // 9000 字节落在“目录到可选单”预算窗口（60,100]，触发 8500 上限。
  const col = collection({ resources: [resource('/assets/record.js', 70, 90, 9000)] });
  const attributed = attribute(col);
  const over = judgeStages(attributed, { fillableMs: 100 });
  const first = over.find((s) => s.stage === 'catalog-to-options');
  assert.equal(first.pass, false);
  assert.equal(first.checks[0].actual, 9000);

  const functional = judgeFunctional({
    options: { ready: true, plotCount: 6 },
    issue: { status: 'confirmed', orderId: 1, request: 'field-1', detail: 'ok' },
    fillable: { ready: true, orderId: 1 },
    delivery: { status: 'unknown', orderId: null, request: 'field-2', detail: '无回执' },
    trace: { status: 'failed', orderId: null, detail: '缺失' },
  });
  // 功能未确认不影响预算判定，反之亦然。
  assert.equal(functional.confirmed, false);
  assert.deepEqual(functional.unknown, ['delivery-booked']);
  assert.deepEqual(functional.failed, ['trace-found']);
  assert.equal(first.pass, false);
});

test('CLS 按滑动窗口给峰值，分阶段口径与全程口径并存', () => {
  const shifts = [
    { startTime: 10, value: 0.06, hadRecentInput: false },
    { startTime: 50, value: 0.05, hadRecentInput: false },
    { startTime: 2000, value: 0.04, hadRecentInput: false },
    { startTime: 2100, value: 0.03, hadRecentInput: true },
  ];
  const layout = layoutWindows(shifts, marks);
  assert.ok(layout.overall <= 0.11);
  assert.ok(layout.overall >= 0.1);
  assert.ok(layout.perStage.length === marks.length - 1);
});

test('classify 区分脚本、接口、文档与样式', () => {
  assert.equal(classify('/assets/main-abc.js'), 'script');
  assert.equal(classify('/api/orders'), 'api');
  assert.equal(classify('/'), 'document');
  assert.equal(classify('/field.css'), 'style');
  assert.equal(classify('/favicon.ico'), 'other');
});

test('两份同种子账册快照指纹一致，不同种子不同', () => {
  const fixedClock = () => new Date('2026-12-01T10:00:00.000Z');
  const a = openBook(':memory:', fixedClock);
  const b = openBook(':memory:', fixedClock);
  seedBook(a);
  seedBook(b);
  assert.equal(ledgerFingerprint(a), ledgerFingerprint(b));
  b.perform('observe', 'extra-observe-1', {
    plot: 'ridge', at: '2026-12-01T09:30:00.000Z', sampled: 10, alive: 8,
    moisture: 13, symptoms: 0, observer: '巡山乙', note: '额外巡查',
  });
  assert.notEqual(ledgerFingerprint(a), ledgerFingerprint(b));
  a.close();
  b.close();
});

test('业务输入指纹在同条件下稳定，工况指纹固定', () => {
  assert.equal(inputFingerprint(), inputFingerprint());
  assert.equal(conditionFingerprint(), JSON.stringify(conditions));
  assert.equal(fingerprint({ b: 1, a: 2 }), fingerprint({ a: 2, b: 1 }));
});

function profileStub(overrides = {}) {
  return {
    label: 'x',
    input: { fingerprint: overrides.input ?? 'same-input' },
    conditions: { fingerprint: overrides.conditions ?? 'same-conditions' },
    chromium: { full: overrides.chromium ?? '141.0.7390.37' },
    ledger: { fingerprint: overrides.ledger ?? 'same-ledger' },
    functional: { confirmed: overrides.confirmed ?? true, items: [], unknown: [], failed: [] },
    probes: [],
    budgets: {
      stages: [{ stage: 'catalog-to-options', pass: true, checks: [], crossStageRequests: 0 }],
      layout: { limit: 0.1, overall: 0, pass: true },
    },
    warm: null,
    cold: { attribution: { stages: [] } },
  };
}

test('comparability 在输入或工况不同时给出不可比原因', () => {
  const base = profileStub();
  assert.equal(comparability(base, profileStub()).comparable, true);
  const otherInput = profileStub({ input: 'different-input' });
  const result = comparability(base, otherInput);
  assert.equal(result.comparable, false);
  assert.ok(result.reasons.some((r) => r.includes('业务输入不同')));
  const otherCondition = profileStub({ conditions: 'different-condition' });
  assert.ok(comparability(base, otherCondition).reasons.some((r) => r.includes('测量工况不同')));
  const otherBrowser = profileStub({ chromium: '140.0.0.0' });
  assert.ok(comparability(base, otherBrowser).reasons.some((r) => r.includes('浏览器版本不同')));
});

test('只有最末台账相同且中间办理齐全时对比材料才充分', () => {
  const base = profileStub();
  const current = profileStub();
  const ok = compareProfiles(base, current);
  assert.equal(ok.sufficient, true);

  const differentLedger = profileStub({ ledger: 'other-ledger' });
  assert.equal(compareProfiles(base, differentLedger).sufficient, false);

  const incompleteFlow = profileStub({ confirmed: false });
  assert.equal(compareProfiles(base, incompleteFlow).sufficient, false);
});
