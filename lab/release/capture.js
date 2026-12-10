import { chromium } from 'playwright-core';
import { conditions, requiredChromium } from './conditions.js';

// 页面内插桩：记录阶段标记、布局位移，并包装 fetch，
// 让每个请求都带一个调用序号，浏览器侧和 CDP 侧可按同一序号对账。
function instrument() {
  performance.setResourceTimingBufferSize(500);
  // writes 存 sessionStorage：addInitScript 在每次导航后会重置内存对象，
  // 但无回执探针需要在重开页面后取回被中断写操作的办理号与请求体。
  const writesKey = '__hill-writes';
  const readWrites = () => {
    try { return JSON.parse(sessionStorage.getItem(writesKey) ?? '[]'); }
    catch { return []; }
  };
  window.__hill = { marks: [], calls: [], shifts: [], writes: readWrites() };

  // 页面加载起点：入口脚本和文档在第一个业务标记前就已完成，
  // 必须有一个时间 0 的锚点，否则首阶段传输会漏掉整包入口块。
  window.__stage = (name) => {
    const time = performance.now();
    performance.mark(name);
    window.__hill.marks.push({ name, time });
  };
  performance.mark('page:start');
  window.__hill.marks.push({ name: 'page:start', time: 0 });

  const persistWrite = (record) => {
    const rows = readWrites();
    rows.push(record);
    sessionStorage.setItem(writesKey, JSON.stringify(rows));
  };

  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__hill.shifts.push({
        startTime: entry.startTime, value: entry.value, hadRecentInput: entry.hadRecentInput,
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });

  let sequence = 0;
  const nativeFetch = window.fetch;
  window.fetch = async (input, init = {}) => {
    const callId = 'c' + (++sequence);
    const sourceUrl = typeof input === 'string' ? input : input?.url ?? String(input);
    const url = new URL(sourceUrl, location.href).href;
    const baseMethod = init.method ?? (typeof input !== 'string' ? input?.method : undefined) ?? 'GET';
    const method = baseMethod.toUpperCase();
    let requestBody = null;
    if (init.body) {
      try { requestBody = JSON.parse(init.body); } catch { requestBody = init.body; }
    }
    // Request.headers 可能为只读，先复制再追加关联头，保证头一定随请求发出。
    const headers = new Headers(init.headers ?? (typeof input !== 'string' ? input?.headers : undefined) ?? {});
    headers.set('X-Hill-Call', callId);
    const startedAt = performance.now();
    const record = { callId, url, method, startedAt, requestBody, endedAt: null, ok: null, status: null, body: null };
    window.__hill.calls.push(record);
    // 写操作的调用单独持久化：导航会重置普通流水，
    // 但无回执探针要在重开后仍能取回办理号与请求体。
    if (method === 'POST') persistWrite(record);
    try {
      const response = await nativeFetch(input, { ...init, headers });
      record.endedAt = performance.now();
      record.status = response.status;
      record.ok = response.ok;
      try {
        record.body = await response.clone().json();
      } catch { record.body = null; }
      return response;
    } catch (error) {
      record.endedAt = performance.now();
      record.failed = error?.name ?? 'TypeError';
      throw error;
    }
  };
}

export async function launch() {
  const executablePath = process.env.CHROMIUM_PATH ?? chromium.executablePath();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
  });
  const version = browser.version();
  const major = /(?:Chrome\/)?(\d+)/.exec(version)?.[1];
  if (major !== String(requiredChromium.major)) {
    await browser.close();
    throw new Error('需要真实 Chromium ' + requiredChromium.major + '，当前为 ' + version +
      '（' + executablePath + '）。可用 CHROMIUM_PATH 指定正确的浏览器。');
  }
  return { browser, version, executablePath };
}

// 新建一个固定工况的测量上下文：390×844、移动触摸、
// 50ms 延迟 / 下行 720000 / 上行 270000 / 三倍 CPU。
// cold=false 时保留浏览器缓存，用于温缓存重开测量。
export async function newMeasuredContext(browser, { cold = true } = {}) {
  const context = await browser.newContext({
    viewport: { ...conditions.viewport },
    isMobile: conditions.isMobile,
    hasTouch: conditions.hasTouch,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(instrument);

  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled', { cacheDisabled: cold });
  await session.send('Network.emulateNetworkConditions', {
    offline: conditions.network.offline,
    latency: conditions.network.latencyMs,
    downloadThroughput: conditions.network.downloadBytesPerSecond,
    uploadThroughput: conditions.network.uploadBytesPerSecond,
  });
  await session.send('Emulation.setCPUThrottlingRate', { rate: conditions.cpuThrottlingRate });

  // CDP 侧请求流水。callId 来自页面注入的 X-Hill-Call 头，
  // 用来把传输字节和页面里的 fetch 调用（含办理号、响应体）对上。
  const requests = new Map();
  const headerOf = (headers, name) => {
    const lower = name.toLowerCase();
    const found = Object.entries(headers).find(([key]) => key.toLowerCase() === lower);
    return found ? found[1] : null;
  };
  const makeNetworkHandler = (map) => (method, params) => {
    if (method === 'Network.requestWillBeSent') {
      const callId = headerOf(params.request.headers, 'X-Hill-Call');
      map.set(params.requestId, {
        requestId: params.requestId, callId,
        url: params.request.url, method: params.request.method,
        wallTime: params.wallTime,
        sendStart: params.timestamp,
        responseStart: null, responseEnd: null,
        encodedBodySize: 0, transferSize: 0, fromCache: false, mimeType: null,
        status: null,
      });
    } else if (method === 'Network.responseReceived') {
      const row = map.get(params.requestId);
      if (!row) return;
      row.responseStart = params.response.timing?.requestTime ?? null;
      row.status = params.response.status;
      row.mimeType = params.response.mimeType;
      row.fromCache = Boolean(params.response.fromDiskCache || params.response.fromPrefetchCache);
    } else if (method === 'Network.loadingFinished') {
      const row = map.get(params.requestId);
      if (!row) return;
      row.responseEnd = params.timestamp;
      row.encodedBodySize = params.encodedDataLength ?? 0;
      row.transferSize = params.encodedDataLength ?? 0;
    } else if (method === 'Network.loadingFailed') {
      const row = map.get(params.requestId);
      if (!row) return;
      row.responseEnd = params.timestamp;
      row.failed = params.errorText ?? 'failed';
      row.fromCache = Boolean(params.fromCache);
    }
  };
  const onEvent = makeNetworkHandler(requests);
  session.on('Network.requestWillBeSent', (params) => onEvent('Network.requestWillBeSent', params));
  session.on('Network.responseReceived', (params) => onEvent('Network.responseReceived', params));
  session.on('Network.loadingFinished', (params) => onEvent('Network.loadingFinished', params));
  session.on('Network.loadingFailed', (params) => onEvent('Network.loadingFailed', params));

  return {
    context, page, session, errors, cold,
    // 在同一上下文里开新页面：共享浏览器缓存，因此可用于温缓存重开测量。
    // 新页面有独立的插桩状态与 CDP 流水，避免和冷流程的数字混在一起。
    async newPage() {
      const next = await context.newPage();
      next.setDefaultTimeout(10000);
      next.on('pageerror', (error) => errors.push(error.message));
      await next.addInitScript(instrument);
      const nextSession = await context.newCDPSession(next);
      await nextSession.send('Network.enable');
      await nextSession.send('Network.setCacheDisabled', { cacheDisabled: false });
      await nextSession.send('Network.emulateNetworkConditions', {
        offline: conditions.network.offline,
        latency: conditions.network.latencyMs,
        downloadThroughput: conditions.network.downloadBytesPerSecond,
        uploadThroughput: conditions.network.uploadBytesPerSecond,
      });
      await nextSession.send('Emulation.setCPUThrottlingRate', { rate: conditions.cpuThrottlingRate });

      const nextRequests = new Map();
      const nextHandler = makeNetworkHandler(nextRequests);
      const bind = (method) => nextSession.on(method, (params) => nextHandler(method, params));
      bind('Network.requestWillBeSent');
      bind('Network.responseReceived');
      bind('Network.loadingFinished');
      bind('Network.loadingFailed');

      return {
        context, page: next, session: nextSession, errors, cold: false,
        async collect() {
          const inPage = await next.evaluate(() => ({
            marks: window.__hill.marks,
            calls: window.__hill.calls,
            writes: window.__hill.writes,
            shifts: window.__hill.shifts,
            resources: performance.getEntriesByType('resource').map((entry) => entry.toJSON()),
            screen: { width: window.innerWidth, content: document.documentElement.scrollWidth },
          }));
          return { ...inPage, cdp: [...nextRequests.values()], cold: false };
        },
        async close() { await next.close(); },
      };
    },
    async collect() {
      const inPage = await page.evaluate(() => ({
        marks: window.__hill.marks,
        calls: window.__hill.calls,
        writes: window.__hill.writes,
        shifts: window.__hill.shifts,
        resources: performance.getEntriesByType('resource').map((entry) => entry.toJSON()),
        screen: { width: window.innerWidth, content: document.documentElement.scrollWidth },
      }));
      return { ...inPage, cdp: [...requests.values()], cold };
    },
    async close() { await context.close(); },
  };
}

// 韧性探针用的故障注入。两条路线：
// 1) swallow：请求由服务器真正办理（route.fetch 抵达服务器），但浏览器收不到正常回执；
// 2) drop：请求在到达服务器前中断，办理是否生效确实未知。
// 处理器保证每条路由只结算一次，避免重复注册时抛“Route is already handled”。
export function failWithoutReceipt(page, predicate, mode) {
  return page.route(predicate, async (route) => {
    if (mode === 'swallow') {
      try {
        await route.fetch();
      } catch {
        // 服务器侧不可达时退化为纯中断，下面统一 abort。
      }
      try {
        await route.abort('failed');
      } catch {
        // 路由已结算则忽略，避免故障注入本身中断探针。
      }
    } else {
      try {
        await route.abort('failed');
      } catch {
        // 已结算路由忽略。
      }
    }
  });
}

export function clearRoute(page, predicate) {
  return page.unroute(predicate).catch(() => {});
}
