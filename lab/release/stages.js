// 阶段定义。每个阶段对应发布员要核对的一个办理窗口，
// 起止都由页面内 performance.mark 锚定，避免用“页面就绪时刻”这种含糊口径。
export const stages = Object.freeze([
  // 冷启动窗口只承载文档与入口块（在目录出现前已完成），不参与预算判定，
  // 但单独列示，让发布员能看到“目录能打开”本身付出的传输。
  Object.freeze({ id: 'cold-start', start: 'page:start', end: 'nav:home',
    title: '冷启动：文档与入口块（目录出现前）' }),
  // 预算窗口严格按需求口径：从目录（home 已就绪）到记录页可选单。
  Object.freeze({ id: 'catalog-to-options', start: 'nav:home', end: 'record:options',
    title: '目录到可选单' }),
  Object.freeze({ id: 'dispatch-preview', start: 'nav:dispatch', end: 'dispatch:ready',
    title: '派工预览（方案与水量读数）' }),
  Object.freeze({ id: 'issue-confirm', start: 'nav:dispatch', end: 'dispatch:reloaded',
    title: '签发正式确认' }),
  Object.freeze({ id: 'ledger-to-fillable', start: 'nav:ledger', end: 'ledger:fillable',
    title: '打开台账到首次可填实浇' }),
  Object.freeze({ id: 'deliver-booked', start: 'nav:ledger', end: 'ledger:watered',
    title: '登记实浇确实入账' }),
  Object.freeze({ id: 'trace-found', start: 'nav:trace', end: 'trace:ready',
    title: '追溯查到记录' }),
]);

export function classify(pathname) {
  if (pathname.startsWith('/assets/')) return 'script';
  if (pathname.startsWith('/api/')) return 'api';
  if (pathname === '/' || pathname.endsWith('.html')) return 'document';
  if (pathname.endsWith('.css')) return 'style';
  return 'other';
}

function mergeRequests(collection) {
  const calls = new Map(collection.calls.map((call) => [call.callId, call]));
  // 主数据用页面 resource timing：它与 performance.mark 同一时间基，
  // 阶段归属才准确。CDP 仅用于补失败请求和核对缓存来源。
  const cdpByCall = new Map(collection.cdp
    .filter((row) => row.callId)
    .map((row) => [row.callId, row]));
  const cdpByUrl = new Map();
  for (const row of collection.cdp) {
    if (!cdpByUrl.has(row.url)) cdpByUrl.set(row.url, row);
  }

  const rows = collection.resources
    .filter((entry) => entry.name.startsWith('http'))
    .map((entry) => {
      const url = new URL(entry.name);
      const cdp = cdpByUrl.get(entry.name);
      return {
        requestId: cdp?.requestId ?? null,
        callId: null,
        method: cdp?.method ?? 'GET',
        path: url.pathname,
        query: url.search,
        kind: classify(url.pathname),
        // transferSize=0 即缓存复用（immutable 资源命中）；冷缓存下应全部 >0。
        transferSize: entry.transferSize,
        encodedBodySize: entry.encodedBodySize,
        fromCache: entry.transferSize === 0 && entry.decodedBodySize > 0,
        startedAt: entry.startTime,
        endedAt: entry.responseEnd,
        status: cdp?.status ?? null,
        failed: null,
        requestBody: null,
        responseBody: null,
        mimeType: cdp?.mimeType ?? null,
      };
    });

  // 用 fetch 调用把办理号、请求体和响应体补到对应 API 行上。
  // resource timing 不带方法，POST 写请求的 timing 行默认是 GET，
  // 因此先按路径（含查询串）关联，再用调用的真实方法与办理号覆盖。
  // POST 写请求可能跨越两个操作（在 A 窗口发出、刷新后的 B 窗口才完成），
  // 时间区间归属在后续统一处理，这里不要求落在同一窗口。
  const apiRows = rows.filter((row) => row.kind === 'api');
  const claimed = new Set();
  for (const call of collection.calls) {
    const url = new URL(call.url, 'http://local');
    let target = apiRows.find((row) => row.callId === call.callId);
    if (!target) {
      target = apiRows.find((row) => !claimed.has(row) && row.path === url.pathname &&
        (!url.search || row.query === url.search)) ?? null;
    }
    if (target) {
      claimed.add(target);
      target.callId = call.callId;
      target.method = call.method;
      target.requestBody = call.requestBody ?? target.requestBody;
      target.responseBody = call.body ?? target.responseBody;
      if (call.failed) {
        target.failed = call.failed;
        target.status = call.status;
      }
    }
  }

  // 被路由层中断、没有 resource timing 的请求（无回执探针）也要保留为证据行。
  // 已能与某条 resource 行按路径+方法+时间重叠对上的调用不再重复建行。
  for (const call of collection.calls) {
    if (rows.some((row) => row.callId === call.callId)) continue;
    const url = new URL(call.url, 'http://local');
    const overlapping = rows.some((row) => row.method === call.method &&
      row.path === url.pathname && row.kind === 'api' &&
      row.startedAt !== null && row.endedAt !== null &&
      call.startedAt !== null && call.endedAt !== null &&
      call.startedAt <= row.endedAt && call.endedAt >= row.startedAt);
    if (overlapping) continue;
    rows.push({
      requestId: cdpByCall.get(call.callId)?.requestId ?? null,
      callId: call.callId, method: call.method,
      path: url.pathname, query: url.search, kind: classify(url.pathname),
      transferSize: 0, encodedBodySize: 0, fromCache: false,
      startedAt: call.startedAt, endedAt: call.endedAt,
      status: call.status, failed: call.failed ?? (call.ok === false ? 'http' : null),
      requestBody: call.requestBody, responseBody: call.body ?? null, mimeType: null,
    });
  }
  return rows;
}

function markTime(collection, name) {
  const mark = collection.marks.find((row) => row.name === name);
  return mark ? mark.time : null;
}

function stageIndexAt(marks, time) {
  let index = -1;
  for (let i = 0; i < marks.length; i += 1) {
    if (marks[i].time <= time) index = i;
    else break;
  }
  return index;
}

function emptyLedger() {
  return {
    requests: 0,
    scriptTransfer: 0, scriptResponse: 0, scriptRequests: 0,
    scriptCachedBytes: 0,
    apiTransfer: 0, apiResponse: 0, apiRequests: 0,
    cachedRequests: 0, networkRequests: 0,
    paths: [],
  };
}

function addToLedger(ledger, row) {
  ledger.requests += 1;
  if (row.fromCache || row.transferSize === 0) {
    ledger.cachedRequests += 1;
    if (row.kind === 'script') ledger.scriptCachedBytes += row.encodedBodySize;
  } else {
    ledger.networkRequests += 1;
  }
  if (row.kind === 'script') {
    ledger.scriptTransfer += row.transferSize;
    ledger.scriptResponse += row.encodedBodySize;
    ledger.scriptRequests += 1;
    ledger.paths.push(row.path);
  } else if (row.kind === 'api') {
    ledger.apiTransfer += row.transferSize;
    ledger.apiResponse += row.encodedBodySize;
    ledger.apiRequests += 1;
    ledger.paths.push(row.path + row.query);
  }
}

export function attribute(collection) {
  const requests = mergeRequests(collection);
  const marks = [...collection.marks].sort((a, b) => a.time - b.time);
  const named = (name) => markTime(collection, name);

  const windows = stages.map((stage) => ({
    ...stage,
    lower: named(stage.start),
    upper: named(stage.end),
    ledger: emptyLedger(),
    crossStage: [],
    items: [],
  }));

  // 按时间区间归属：资源落在哪个窗口的 (lower, upper] 就归哪个窗口，
  // 不依赖“结束时刻恰好等于窗口结束标记”。
  const windowAt = (time) => windows.find((window) =>
    window.lower !== null && window.upper !== null &&
    time > window.lower && time <= window.upper) ?? null;

  for (const row of requests) {
    if (row.endedAt === null || row.endedAt === undefined) continue;
    const endIndex = stageIndexAt(marks, row.endedAt);
    const startIndex = row.startedAt === null || row.startedAt === undefined
      ? endIndex : stageIndexAt(marks, row.startedAt);
    row.startStage = startIndex >= 0 ? marks[startIndex]?.name ?? null : null;
    row.endStage = endIndex >= 0 ? marks[endIndex]?.name ?? null : null;
    const endWindow = windowAt(row.endedAt);
    if (!endWindow) continue;
    const startWindow = row.startedAt === null || row.startedAt === undefined
      ? endWindow : (windowAt(row.startedAt) ?? endWindow);
    row.crossesStages = startWindow !== endWindow;
    // 跨越两个操作的请求单独列出，读报告的人据此核对它实际影响哪个办理；
    // 它不进入任何窗口的传输预算。
    if (row.crossesStages) endWindow.crossStage.push(row);
    else {
      addToLedger(endWindow.ledger, row);
      endWindow.items.push(row);
    }
  }

  const results = windows.map((window) => ({
    stage: window.id,
    title: window.title,
    basis: window.basis,
    lowerMark: window.start,
    upperMark: window.end,
    lowerTime: window.lower,
    upperTime: window.upper,
    elapsedMs: window.lower !== null && window.upper !== null
      ? Math.round(window.upper - window.lower) : null,
    requests: window.ledger.requests,
    networkRequests: window.ledger.networkRequests,
    cachedRequests: window.ledger.cachedRequests,
    scripts: {
      requests: window.ledger.scriptRequests,
      transfer: window.ledger.scriptTransfer,
      cachedBytes: window.ledger.scriptCachedBytes,
      response: window.ledger.scriptResponse,
      paths: [...new Set(window.ledger.paths.filter((p) => p.startsWith('/assets/')))],
    },
    api: {
      requests: window.ledger.apiRequests,
      transfer: window.ledger.apiTransfer,
      response: window.ledger.apiResponse,
      paths: [...new Set(window.ledger.paths.filter((p) => p.startsWith('/api/')))],
    },
    crossStage: window.crossStage.map(serializeRequest),
    items: window.items.map(serializeRequest),
  }));

  return { requests, marks, stages: results };
}

// 报告渲染用的精简请求行：含资源、传输、状态与办理号，便于逐条独立核实。
function serializeRequest(row) {
  return {
    method: row.method, path: row.path, query: row.query, kind: row.kind,
    transferSize: row.transferSize, encodedBodySize: row.encodedBodySize,
    fromCache: row.fromCache, status: row.status, failed: row.failed ?? null,
    startStage: row.startStage ?? null, endStage: row.endStage ?? null,
    request: row.requestBody?.request ?? null,
  };
}

// 布局位移：沿用既有滑动窗口口径，分别给全程峰值和各阶段峰值。
export function layoutWindows(shifts, markList) {
  const marks = [...markList].sort((a, b) => a.time - b.time);
  const score = (list) => {
    let peak = 0;
    let first = -Infinity;
    let prior = -Infinity;
    let total = 0;
    for (const shift of list.filter((row) => !row.hadRecentInput)
      .sort((a, b) => a.startTime - b.startTime)) {
      if (shift.startTime - prior > 1000 || shift.startTime - first > 5000) {
        first = shift.startTime;
        total = 0;
      }
      total += shift.value;
      prior = shift.startTime;
      peak = Math.max(peak, total);
    }
    return Math.round(peak * 10000) / 10000;
  };
  const overall = score(shifts);
  const perStage = marks.slice(1).map((mark, index) => ({
    mark: mark.name,
    cls: score(shifts.filter((row) =>
      row.startTime > marks[index].time && row.startTime <= mark.time)),
  }));
  return { overall, perStage };
}
