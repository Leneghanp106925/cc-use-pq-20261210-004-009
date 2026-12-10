import { budgets, layoutShiftLimit } from './conditions.js';

// 每个阶段独立给出预算判断；功能办理证明与预算超支互不掩盖：
// 办理齐全但超预算 → 功能通过、预算失败；资源正常但订单未确认 → 预算通过、功能失败。
export function judgeStages(attributed, timings) {
  const byId = new Map(attributed.stages.map((stage) => [stage.stage, stage]));
  return budgets.map((budget) => {
    const stage = byId.get(budget.stage);
    if (!stage) {
      return { stage: budget.stage, title: budget.title, available: false, checks: [], pass: false,
        reason: '缺少该阶段的测量标记' };
    }
    const checks = [];
    if (budget.limits.scriptTransferBytes !== undefined) {
      const actual = stage.scripts.transfer;
      checks.push({
        name: '脚本传输（冷缓存，窗口内完成响应）',
        limit: budget.limits.scriptTransferBytes, unit: 'bytes', actual,
        pass: actual <= budget.limits.scriptTransferBytes,
      });
    }
    if (budget.limits.scriptAndApiTransferBytes !== undefined) {
      const actual = stage.scripts.transfer + stage.api.transfer;
      checks.push({
        name: '脚本与接口新增传输（窗口内完成响应）',
        limit: budget.limits.scriptAndApiTransferBytes, unit: 'bytes', actual,
        pass: actual <= budget.limits.scriptAndApiTransferBytes,
      });
    }
    if (budget.limits.fillableMs !== undefined) {
      const actual = timings.fillableMs ?? stage.elapsedMs;
      checks.push({
        name: '首次可填写实浇耗时',
        limit: budget.limits.fillableMs, unit: 'ms', actual,
        pass: actual !== null && actual <= budget.limits.fillableMs,
      });
    }
    return {
      stage: budget.stage, title: budget.title, basis: budget.basis, available: true,
      elapsedMs: stage.elapsedMs,
      requests: { total: stage.requests, network: stage.networkRequests, cached: stage.cachedRequests },
      crossStageRequests: stage.crossStage.length,
      checks,
      pass: checks.every((check) => check.pass),
    };
  });
}

export function judgeLayout(layout) {
  return {
    limit: layoutShiftLimit,
    overall: layout.overall,
    pass: layout.overall <= layoutShiftLimit,
    perStage: layout.perStage,
  };
}

// 功能办理证明：每一项都给出状态、正式订单/办理号和独立核实路径。
// status: confirmed（重开后在账册/追溯中核实） | failed（页面明确报错） | unknown（回执缺失且无法核实）
export function judgeFunctional(evidence) {
  const items = [];
  items.push({
    step: 'catalog-options', title: '目录可选单',
    status: evidence.options.ready ? 'confirmed' : 'failed',
    detail: evidence.options.ready
      ? '记录页样地可选单渲染，含 ' + evidence.options.plotCount + ' 个样地'
      : '可选单未出现',
    verify: '浏览器页面 /?view=record 的“样地”选择框；GET /api/overview',
  });
  items.push({
    step: 'issue-confirm', title: '签发正式确认',
    status: evidence.issue.status,
    orderId: evidence.issue.orderId ?? null,
    request: evidence.issue.request ?? null,
    detail: evidence.issue.detail,
    verify: evidence.issue.orderId
      ? 'GET /api/orders?status=issued 中派工 #' + evidence.issue.orderId +
        '；办理号 ' + evidence.issue.request
      : 'POST /api/write/issue（办理号 ' + (evidence.issue.request ?? '缺失') + '）',
  });
  items.push({
    step: 'first-fillable', title: '首次能填实浇',
    status: evidence.fillable.ready ? 'confirmed' : 'failed',
    orderId: evidence.fillable.orderId ?? null,
    detail: evidence.fillable.ready
      ? '派工 #' + evidence.fillable.orderId + ' 的实浇输入框可填写'
      : '实浇输入框未出现',
    verify: '浏览器页面 /?view=ledger 中 [data-order-status="issued"] 表单',
  });
  items.push({
    step: 'delivery-booked', title: '登记确实入账',
    status: evidence.delivery.status,
    orderId: evidence.delivery.orderId ?? null,
    request: evidence.delivery.request ?? null,
    detail: evidence.delivery.detail,
    verify: evidence.delivery.orderId
      ? 'GET /api/orders 中派工 #' + evidence.delivery.orderId +
        ' 状态 watered 及 delivery 明细；办理号 ' + evidence.delivery.request
      : 'POST /api/write/deliver（办理号 ' + (evidence.delivery.request ?? '缺失') + '）',
  });
  items.push({
    step: 'trace-found', title: '追溯查到记录',
    status: evidence.trace.status,
    orderId: evidence.trace.orderId ?? null,
    detail: evidence.trace.detail,
    verify: 'GET /api/trace?plot=ridge 与 /api/trace.csv?plot=ridge 中的实浇事件',
  });
  return {
    items,
    confirmed: items.every((item) => item.status === 'confirmed'),
    unknown: items.filter((item) => item.status === 'unknown').map((item) => item.step),
    failed: items.filter((item) => item.status === 'failed').map((item) => item.step),
  };
}

// 两份画像的可比性判断。业务输入指纹或工况指纹不同，
// 则受影响的阶段数字不得直接比较，并写明原因。
export function comparability(a, b) {
  const reasons = [];
  if (a.input.fingerprint !== b.input.fingerprint) {
    reasons.push('业务输入不同（种子账册/时钟/提交内容不一致），全部阶段传输与耗时数字不可比');
  }
  if (a.conditions.fingerprint !== b.conditions.fingerprint) {
    reasons.push('测量工况不同（视口、网络、CPU 节流或缓存策略不一致），全部阶段传输与耗时数字不可比');
  }
  if (a.chromium.full !== b.chromium.full) {
    reasons.push('浏览器版本不同（' + a.chromium.full + ' vs ' + b.chromium.full + '），耗时数字不可比');
  }
  const comparable = reasons.length === 0;
  return {
    comparable,
    reasons,
    basis: {
      input: { a: a.input.fingerprint, b: b.input.fingerprint, equal: a.input.fingerprint === b.input.fingerprint },
      conditions: { a: a.conditions.fingerprint, b: b.conditions.fingerprint, equal: a.conditions.fingerprint === b.conditions.fingerprint },
      chromium: { a: a.chromium.full, b: b.chromium.full, equal: a.chromium.full === b.chromium.full },
      ledger: {
        a: a.ledger.fingerprint, b: b.ledger.fingerprint,
        equal: a.ledger.fingerprint === b.ledger.fingerprint,
      },
    },
  };
}
