import { clock, crewName, deliveryAt, deliveryNote } from './fixtures.js';
import { clearRoute, failWithoutReceipt } from './capture.js';

const link = (page, name) => page.getByRole('link', { name, exact: true }).click();
const button = (page, name) => page.getByRole('button', { name, exact: true }).click();
const mark = (page, name) => page.evaluate((value) => window.__stage(value), name);

function waitView(page, view) {
  return page.locator('[data-view="' + view + '"]').waitFor();
}

function writeCall(collection, action) {
  // 当前页 calls 优先（含被 4xx 驳回的调用）；导航后 calls 被重置时，
  // 再回退到 sessionStorage 持久化的 writes（无回执探针场景）。
  const live = collection.calls.filter((call) =>
    call.method === 'POST' && pathOf(call) === '/api/write/' + action);
  if (live.length) return live.at(-1);
  const persisted = (collection.writes ?? []).filter((call) =>
    call.method === 'POST' && pathOf(call) === '/api/write/' + action);
  return persisted.at(-1) ?? null;
}

// 页面 fetch 的 url 可能是绝对地址，也可能是相对路径，统一按页面来源解析。
function pathOf(call) {
  try {
    return new URL(call.url, call.url?.startsWith('http') ? undefined : 'http://local').pathname;
  } catch {
    return String(call.url ?? '');
  }
}

// 冷缓存主流程：目录 → 可选单 → 签发 → 台账可填 → 实浇入账 → 追溯。
// 每个办理窗口的起止都用页面内标记锚定，回执与办理号从 fetch 流水中取证。
export async function coldFlow(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await mark(page, 'nav:home');

  await link(page, '巡查记录');
  await waitView(page, 'record');
  const plotOptions = page.locator('select[name="plot"] option');
  await plotOptions.nth(5).waitFor({ state: 'attached' });
  const plotCount = await plotOptions.count();
  await mark(page, 'record:options');

  await link(page, '补水派工');
  await mark(page, 'nav:dispatch');
  await waitView(page, 'dispatch');
  await page.locator('[data-plan]').waitFor();
  const budget = Number(await page.locator('[data-budget]').getAttribute('data-budget'));
  await mark(page, 'dispatch:ready');

  await page.getByLabel('班组名称').fill(crewName);
  harness.setClock(clock.issued);
  await button(page, '签发补水派工');
  await page.locator('[data-water="303"]').waitFor();
  await waitView(page, 'dispatch');
  await mark(page, 'dispatch:reloaded');

  await link(page, '作业台账');
  const navLedger = await page.evaluate(() => performance.now());
  await mark(page, 'nav:ledger');
  const fillable = page.locator('[data-order-status="issued"] input[name="at"]').first();
  await fillable.waitFor();
  // 从进入台账的导航时刻到首个实浇输入框可填，按固定节流工况实测。
  const fillableMs = Math.round((await page.evaluate(() => performance.now())) - navLedger);
  await mark(page, 'ledger:fillable');
  const orderId = Number((await page.locator('[data-order]').first().getAttribute('data-order')));

  await page.getByLabel('青石岭实浇（升）').fill('100');
  await page.getByLabel('浇灌时间（UTC）').fill(deliveryAt);
  await page.getByLabel('办理说明').fill(deliveryNote);
  harness.setClock(clock.watered);
  await button(page, '登记实浇量');
  await page.locator('[data-order-status="watered"]').waitFor();
  await mark(page, 'ledger:watered');

  await link(page, '巡查记录');
  await waitView(page, 'record');
  await link(page, '作业台账');
  await page.locator('[data-order-status="watered"]').waitFor();

  await mark(page, 'nav:trace');
  const trace = await page.evaluate(async () => {
    const response = await fetch('/api/trace?plot=ridge');
    return response.json();
  });
  await mark(page, 'trace:ready');

  const collection = await ctx.collect();
  const issueCall = writeCall(collection, 'issue');
  const deliverCall = writeCall(collection, 'deliver');
  const traceDelivery = trace.events.find((event) => event.kind === 'delivery');

  return {
    collection,
    fillableMs,
    options: { ready: plotCount >= 6, plotCount },
    budget,
    issue: {
      status: issueCall?.ok ? 'confirmed' : (issueCall ? 'failed' : 'unknown'),
      orderId: issueCall?.body?.value?.id ?? null,
      request: issueCall?.requestBody?.request ?? null,
      detail: issueCall?.ok
        ? '派工 #' + issueCall.body.value.id + ' 已签发，状态 issued，重开后仍在待出水列表'
        : (issueCall ? ('签发被拒绝：' + (issueCall.body?.message ?? 'HTTP ' + issueCall.status)) : '未观察到签发请求'),
    },
    fillableEvidence: { ready: true, orderId },
    delivery: {
      status: deliverCall?.ok ? 'confirmed' : (deliverCall ? 'failed' : 'unknown'),
      orderId: deliverCall?.body?.value?.id ?? orderId,
      request: deliverCall?.requestBody?.request ?? null,
      detail: deliverCall?.ok
        ? '派工 #' + deliverCall.body.value.id + ' 状态变为 watered，实浇明细已入账'
        : (deliverCall ? ('登记被拒绝：' + (deliverCall.body?.message ?? 'HTTP ' + deliverCall.status)) : '未观察到登记请求'),
    },
    trace: {
      status: traceDelivery ? 'confirmed' : 'failed',
      orderId: traceDelivery?.number ?? null,
      detail: traceDelivery
        ? '追溯中查到派工 #' + traceDelivery.number + ' 的实浇 ' + traceDelivery.liters + ' 升'
        : '追溯中未查到实浇事件',
    },
  };
}

// 温缓存重开：同一服务器、同一正式订单，用新上下文但保留缓存，
// 再走一遍目录到台账。CDP 里 transferSize=0 的即浏览器复用资源，
// 实际过网络的部分单独统计，二者在报告中分行呈现。
export async function warmFlow(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await mark(page, 'nav:home');
  await link(page, '巡查记录');
  await waitView(page, 'record');
  await page.locator('select[name="plot"] option').nth(5).waitFor({ state: 'attached' });
  await mark(page, 'record:options');
  await link(page, '补水派工');
  await mark(page, 'nav:dispatch');
  await waitView(page, 'dispatch');
  await page.locator('[data-plan]').waitFor();
  await mark(page, 'dispatch:ready');
  await link(page, '作业台账');
  await mark(page, 'nav:ledger');
  await page.locator('[data-order-status="watered"]').waitFor();
  await mark(page, 'ledger:fillable');
  return ctx.collect();
}

async function miniIssue(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await link(page, '补水派工');
  await waitView(page, 'dispatch');
  await page.locator('[data-plan]').waitFor();
  await page.getByLabel('班组名称').fill(crewName);
  harness.setClock(clock.issued);
  await button(page, '签发补水派工');
}

async function reopenLedger(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await link(page, '作业台账');
  await waitView(page, 'ledger');
  const first = page.locator('[data-order]').first();
  if (await first.count()) {
    return {
      orderStatus: await first.getAttribute('data-order-status'),
      hasIssuedForm: await page.locator('[data-order-status="issued"] input[name="at"]').count(),
    };
  }
  return { orderStatus: null, hasIssuedForm: 0, empty: true };
}

// 探针一：签发请求由服务器受理但浏览器没收到回执（swallow）。
// 重开后必须能在台账找到已经生效的派工——结果是“已确认生效”，不是未知。
export async function probeIssueSwallowed(ctx, harness) {
  failWithoutReceipt(ctx.page, '**/api/write/issue', 'swallow');
  let receipt = null;
  try {
    await miniIssue(ctx, harness);
  } catch (error) {
    receipt = error.message;
  }
  clearRoute(ctx.page, '**/api/write/issue');
  const reopened = await reopenLedger(ctx, harness);
  // 必须在重开导航之后采集：导航会重置页面内的 fetch 流水，
  // 但被中断的 POST 记录仍保留在当前调用列表里。
  const collection = await ctx.collect();
  const call = writeCall(collection, 'issue');
  const serverOrder = await harness.get('/api/orders?status=issued');
  const orderId = serverOrder.body.orders?.[0]?.id ?? null;
  return {
    id: 'issue-swallowed',
    title: '签发受理后未收到回执（服务器已办理）',
    receipt: receipt ?? '页面未抛错',
    request: call?.requestBody?.request ?? null,
    reopened,
    serverOrderId: orderId,
    conclusion: reopened.orderStatus === 'issued' && orderId !== null
      ? 'recoverable' : 'unknown',
    detail: reopened.orderStatus === 'issued' && orderId !== null
      ? '重开台账找到已生效派工 #' + orderId + '，办理号 ' + call?.requestBody?.request
      : '重开后找不到派工，签发是否生效无法确认',
  };
}

// 探针二：签发请求未到达服务器（drop）。重开后台账应无派工，
// 结论必须是“确实未知/未生效，可重新签发”，而不是默认成功。
export async function probeIssueDropped(ctx, harness) {
  failWithoutReceipt(ctx.page, '**/api/write/issue', 'drop');
  let receipt = null;
  try {
    await miniIssue(ctx, harness);
  } catch (error) {
    receipt = error.message;
  }
  clearRoute(ctx.page, '**/api/write/issue');
  const reopened = await reopenLedger(ctx, harness);
  const serverOrder = await harness.get('/api/orders?status=issued');
  return {
    id: 'issue-dropped',
    title: '签发请求未送达（受理前中断）',
    receipt: receipt ?? '页面未抛错',
    reopened,
    serverIssuedCount: serverOrder.body.orders?.length ?? 0,
    conclusion: (reopened.orderStatus === null || reopened.hasIssuedForm === 0) &&
      (serverOrder.body.orders?.length ?? 0) === 0 ? 'not-effective' : 'unknown',
    detail: (serverOrder.body.orders?.length ?? 0) === 0
      ? '服务器无派工记录，重开无可办派工，确认未生效，可重新签发'
      : '服务器存在派工但页面无法对应，结果未知',
  };
}

async function fillAndSubmitDelivery(page) {
  await page.locator('[data-order-status="issued"] input[name="at"]').first().waitFor();
  await page.getByLabel('青石岭实浇（升）').fill('100');
  await page.getByLabel('浇灌时间（UTC）').fill(deliveryAt);
  await page.getByLabel('办理说明').fill(deliveryNote);
  await button(page, '登记实浇量');
}

// 探针三：实浇登记受理但回执丢失（swallow）。重开后要能找到
// 已 watered 的派工；若仍停在 issued 才是结果未知。
export async function probeDeliverySwallowed(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await link(page, '补水派工');
  await waitView(page, 'dispatch');
  await page.locator('[data-plan]').waitFor();
  await page.getByLabel('班组名称').fill(crewName);
  harness.setClock(clock.issued);
  await button(page, '签发补水派工');
  await waitView(page, 'dispatch');

  await link(page, '作业台账');
  await waitView(page, 'ledger');
  failWithoutReceipt(page, '**/api/write/deliver', 'swallow');
  harness.setClock(clock.watered);
  let receipt = null;
  try {
    await fillAndSubmitDelivery(page);
  } catch (error) {
    receipt = error.message;
  }
  clearRoute(page, '**/api/write/deliver');

  const reopened = await reopenLedger(ctx, harness);
  const collection = await ctx.collect();
  const call = writeCall(collection, 'deliver');
  const serverOrder = await harness.get('/api/orders');
  const job = serverOrder.body.orders?.find((row) => row.id === 1) ?? null;
  return {
    id: 'delivery-swallowed',
    title: '实浇登记受理后未收到回执（服务器已办理）',
    receipt: receipt ?? '页面未抛错',
    request: call?.requestBody?.request ?? null,
    reopened,
    serverStatus: job?.status ?? null,
    conclusion: job?.status === 'watered' && reopened.orderStatus === 'watered'
      ? 'recoverable' : 'unknown',
    detail: job?.status === 'watered'
      ? '重开台账找到已入账实浇，派工 #1 状态 watered，办理号 ' + call?.requestBody?.request
      : '重开后派工仍为 ' + (job?.status ?? '缺失') + '，实浇是否入账无法确认',
  };
}

// 探针四：旧页面用过期预览依据签发。服务器应明确拒绝（409 stale），
// 发布员据此区分“没收到回执”与“被正式驳回”。
export async function probeStaleIssue(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await link(page, '补水派工');
  await waitView(page, 'dispatch');
  await page.locator('[data-plan]').waitFor();
  const stalePage = page;

  // 在另一张页面先完成一次正式签发，改变方案修订。
  const other = await ctx.context.newPage();
  await other.goto(harness.origin + '/?view=dispatch');
  await waitView(other, 'dispatch');
  await other.locator('[data-plan]').waitFor();
  await other.getByLabel('班组名称').fill('先行作业班');
  harness.setClock(clock.issued);
  await other.getByRole('button', { name: '签发补水派工' }).click();
  await waitView(other, 'dispatch');
  await other.close();

  await stalePage.getByLabel('班组名称').fill(crewName);
  await stalePage.getByRole('button', { name: '签发补水派工' }).click();
  await stalePage.locator('#notice.warning').waitFor();
  const notice = await stalePage.locator('#notice').textContent();
  const collection = await ctx.collect();
  const pool = [...collection.calls, ...(collection.writes ?? [])];
  const calls = pool.filter((call) =>
    call.method === 'POST' && pathOf(call) === '/api/write/issue');
  const rejected = calls.find((call) => call.ok === false);
  const accepted = calls.find((call) => call.ok === true);
  const serverOrders = await harness.get('/api/orders');
  return {
    id: 'stale-issue',
    title: '返回旧页用过期依据签发',
    notice,
    request: rejected?.requestBody?.request ?? null,
    acceptedRequest: accepted?.requestBody?.request ?? null,
    rejectedStatus: rejected?.status ?? null,
    rejectedCode: rejected?.body?.code ?? null,
    serverOrderCount: serverOrders.body.orders?.length ?? 0,
    conclusion: rejected?.status === 409 && rejected?.body?.code === 'stale'
      ? 'rejected' : 'unknown',
    detail: rejected?.status === 409
      ? '服务器以 409 stale 正式驳回旧依据（办理号 ' + rejected?.requestBody?.request +
        '），原派工 #1 不受影响'
      : '未观察到预期的 409 驳回，旧页办理结果未知',
  };
}

// 探针五：材料不足的对照——只让流程走到台账打开，不做任何正式办理。
// 最末台账结构相同但缺少签发/实浇的中间办理证据，对比应判为材料不够。
export async function probeNoTransaction(ctx, harness) {
  const { page } = ctx;
  await page.goto(harness.origin + '/');
  await waitView(page, 'home');
  await mark(page, 'nav:home');
  await link(page, '巡查记录');
  await waitView(page, 'record');
  await mark(page, 'record:options');
  await link(page, '作业台账');
  await mark(page, 'nav:ledger');
  await waitView(page, 'ledger');
  await mark(page, 'ledger:fillable');
  const collection = await ctx.collect();
  const writes = collection.calls.filter((call) => call.method === 'POST');
  return {
    id: 'no-transaction',
    title: '只打开台账、无正式办理的对照',
    postCount: writes.length,
    conclusion: writes.length === 0 ? 'insufficient-material' : 'unknown',
    detail: writes.length === 0
      ? '没有任何签发或实浇办理，最末台账即便结构一致也不能作为功能对比依据'
      : '出现了未预期的写操作',
  };
}
