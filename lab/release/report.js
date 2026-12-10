import { warmComparison } from './compare.js';

const statusText = {
  confirmed: '已确认', failed: '失败', unknown: '未知',
  recoverable: '重开可核实为已生效', 'not-effective': '确认未生效，可重办',
  rejected: '已被正式驳回', 'insufficient-material': '材料不足',
};

function bytes(value) {
  return value.toLocaleString('zh-CN') + ' B';
}

function sign(value) {
  if (value === null || value === undefined) return '—';
  return (value > 0 ? '+' : '') + value.toLocaleString('zh-CN');
}

function verdict(pass) {
  return pass ? '✅ 通过' : '❌ 超预算';
}

const kindText = {
  script: '脚本', api: '接口', document: '文档', style: '样式', other: '其他',
};

function requestRows(stage) {
  const rows = [];
  for (const row of stage.crossStage) {
    rows.push('| 跨操作 | ' + row.method + ' | ' + row.path + row.query +
      ' | ' + (row.startStage ?? '—') + ' → ' + (row.endStage ?? '—') +
      ' | ' + bytes(row.transferSize) + ' | ' + (row.status ?? row.failed ?? '—') +
      ' | ' + (row.request ?? '—') + ' |');
  }
  for (const row of stage.items) {
    rows.push('| ' + (kindText[row.kind] ?? row.kind) + ' | ' + row.method + ' | ' +
      row.path + row.query + ' | ' + stage.title +
      ' | ' + bytes(row.transferSize) + (row.fromCache ? '（缓存复用）' : '') +
      ' | ' + (row.status ?? row.failed ?? '—') + ' | ' + (row.request ?? '—') + ' |');
  }
  return rows;
}

function stageRequestTable(attribution) {
  const lines = ['| 类型 | 方法 | 资源 | 归属窗口 | 传输 | 状态 | 办理号 |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const stage of attribution.stages) {
    lines.push(...requestRows(stage));
  }
  return lines;
}

function functionalTable(profile) {
  const lines = ['| 办理步骤 | 结论 | 正式订单/办理号 | 说明 | 另一位发布员的独立核实路径 |',
    '| --- | --- | --- | --- | --- |'];
  for (const item of profile.functional.items) {
    const order = item.orderId ? ('派工 #' + item.orderId) : '';
    const request = item.request ? ('办理号 ' + item.request) : '';
    const identity = [order, request].filter(Boolean).join('；') || '—';
    lines.push('| ' + item.title + ' | ' + statusText[item.status] + ' | ' +
      identity + ' | ' + item.detail + ' | ' + item.verify + ' |');
  }
  return lines;
}

function budgetTable(profile) {
  const lines = ['| 阶段 | 预算项 | 上限 | 实测 | 判断 |', '| --- | --- | --- | --- | --- |'];
  for (const stage of profile.budgets.stages) {
    if (!stage.available) {
      lines.push('| ' + stage.title + ' | — | — | — | 缺少测量标记 |');
      continue;
    }
    for (const check of stage.checks) {
      lines.push('| ' + stage.title + ' | ' + check.name + ' | ' +
        check.limit.toLocaleString('zh-CN') + ' ' + check.unit + ' | ' +
        check.actual.toLocaleString('zh-CN') + ' ' + check.unit + ' | ' + verdict(check.pass) + ' |');
    }
    lines.push('| ' + stage.title + ' | 窗口请求数（网络/缓存复用） | — | ' +
      stage.requests.network + ' / ' + stage.requests.cached +
      ' | 跨操作请求 ' + stage.crossStageRequests + ' 条 |');
  }
  lines.push('| 全程布局位移 CLS | 峰值 | ' + profile.budgets.layout.limit + ' | ' +
    profile.budgets.layout.overall + ' | ' + verdict(profile.budgets.layout.pass) + ' |');
  return lines;
}

function warmTable(profile) {
  if (!profile.warm) return ['_未采集温缓存数据_'];
  const lines = ['| 阶段 | 过网络请求 | 缓存复用请求 | 脚本网络传输 | 脚本缓存复用 | 接口网络传输 |',
    '| --- | --- | --- | --- | --- | --- |'];
  for (const stage of profile.warm.attribution.stages) {
    lines.push('| ' + stage.title + ' | ' + stage.networkRequests + ' | ' +
      stage.cachedRequests + ' | ' + bytes(stage.scripts.transfer) + ' | ' +
      bytes(stage.scripts.cachedBytes) + ' | ' + bytes(stage.api.transfer) + ' |');
  }
  const cross = profile.warm.attribution.stages.flatMap((stage) => stage.crossStage);
  if (cross.length) {
    lines.push('', '温缓存下跨操作请求（核对实际影响的办理）：');
    lines.push('| 方法 | 资源 | 起 | 止 | 传输 |', '| --- | --- | --- | --- | --- |');
    for (const row of cross) {
      lines.push('| ' + row.method + ' | ' + row.path + row.query + ' | ' +
        (row.startStage ?? '—') + ' | ' + (row.endStage ?? '—') + ' | ' + bytes(row.transferSize) + ' |');
    }
  }
  return lines;
}

function probeTable(profile) {
  if (!profile.probes.length) return ['_未运行韧性探针_'];
  const lines = ['| 探针 | 回执情况 | 重开核实 | 结论 |', '| --- | --- | --- | --- |'];
  for (const probe of profile.probes) {
    const reopen = probe.reopened
      ? '台账状态 ' + (probe.reopened.orderStatus ?? '空') +
        '，可填表单 ' + (probe.reopened.hasIssuedForm ?? '—')
      : (probe.serverStatus !== undefined ? '服务器状态 ' + (probe.serverStatus ?? '缺失') :
        (probe.notice ?? '—'));
    lines.push('| ' + probe.title + ' | ' + (probe.receipt ?? '—') + ' | ' + reopen +
      ' | ' + (statusText[probe.conclusion] ?? probe.conclusion) + '：' + probe.detail + ' |');
  }
  return lines;
}

function identityBlock(profile) {
  const lines = ['- 画像标签：`' + profile.label + '`',
    '- 浏览器：真实 Chromium ' + profile.chromium.full + '（自报 ' + profile.chromium.reported +
    '；' + profile.chromium.executablePath + '）',
    '- 工况指纹：`' + profile.conditions.fingerprint.slice(0, 16) + '…`（390×844，移动触摸，冷缓存，' +
    '延迟 50ms，下行 720000 B/s，上行 270000 B/s，CPU ×3）',
    '- 业务输入指纹：`' + profile.input.fingerprint.slice(0, 16) + '…`',
    '- 构建方式：' + profile.build.mode + '；index.html `' + profile.build.indexHash.slice(0, 12) +
    '`；field.css `' + profile.build.cssHash.slice(0, 12) + '`；manifest `' +
    profile.build.manifestHash.slice(0, 12) + '`',
    '- 账册快照指纹：`' + profile.ledger.fingerprint.slice(0, 16) + '…`',
    '- 追溯 CSV 哈希：`' + profile.traceCsvSha256.slice(0, 16) + '…`',
    '', '构建产物分块（可按路径与哈希复核到同一个构建）：',
    '| 资源 | 入口 | 原始字节 | Brotli | sha256 | 来源模块 |', '| --- | --- | --- | --- | --- | --- |'];
  for (const chunk of profile.build.chunks) {
    lines.push('| ' + chunk.path + ' | ' + (chunk.entry ? '是' : '否') + ' | ' +
      chunk.bytes.toLocaleString('zh-CN') + ' | ' + chunk.brotli.toLocaleString('zh-CN') +
      ' | `' + chunk.sha256.slice(0, 16) + '…` | ' + chunk.sources.join(', ') + ' |');
  }
  return lines;
}

export function renderProfile(profile) {
  const lines = [];
  lines.push('# 发版画像 · ' + profile.label, '');
  lines.push('生成时间：' + profile.startedAt + ' → ' + profile.finishedAt, '');
  lines.push('## 1. 构建、浏览器与账册身份', ...identityBlock(profile), '');
  lines.push('## 2. 功能办理证明', ...functionalTable(profile), '');
  lines.push('### 办理总评');
  if (profile.functional.confirmed) lines.push('- 五项办理全部确认：' + profile.functional.items.map((i) => i.title).join('、'));
  if (profile.functional.failed.length) lines.push('- ❌ 失败步骤：' + profile.functional.failed.join('、'));
  if (profile.functional.unknown.length) lines.push('- ⚠️ 结果未知步骤：' + profile.functional.unknown.join('、'));
  lines.push('');
  lines.push('## 3. 分阶段预算判断（冷缓存）', ...budgetTable(profile), '');
  lines.push('### 各阶段请求与跨操作归属');
  lines.push(...stageRequestTable(profile.cold.attribution), '');
  lines.push('### 布局位移分阶段');
  lines.push('| 标记 | CLS |', '| --- | --- |');
  for (const row of profile.budgets.layout.perStage) {
    lines.push('| ' + row.mark + ' | ' + row.cls + ' |');
  }
  lines.push('');
  lines.push('## 4. 温缓存重开（同一正式订单）', ...warmTable(profile), '');
  lines.push('## 5. 旧页与无回执韧性探针', ...probeTable(profile), '');
  if (profile.cold.pageErrors.length) {
    lines.push('## 6. 页面错误');
    lines.push(...profile.cold.pageErrors.map((error) => '- ' + error), '');
  }
  return lines.join('\n');
}

function fmt(value, unit = '') {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('zh-CN') + (unit ? ' ' + unit : '');
}

function compareStageTable(comparison, warmRows) {
  const lines = ['| 阶段 | 预算项 | 上限 | 基线 | 当前 | 差值 | 基线判断 | 当前判断 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const row of comparison.stageRows) {
    if (row.missing) {
      lines.push('| ' + row.title + ' | 当前画像缺该阶段 | — | — | — | — | — | — |');
      continue;
    }
    for (const check of row.checks) {
      lines.push('| ' + row.title + ' | ' + check.name + ' | ' +
        fmt(check.limit, check.unit) + ' | ' +
        fmt(check.base) + ' | ' + fmt(check.current) + ' | ' +
        sign(check.diff) + ' | ' + verdict(check.basePass) + ' | ' + verdict(check.currentPass) + ' |');
    }
  }
  lines.push('| 全程 CLS | 峰值 | ' + comparison.layout.limit + ' | ' +
    comparison.layout.base + ' | ' + comparison.layout.current + ' | ' +
    sign(comparison.layout.current - comparison.layout.base) + ' | ' +
    verdict(comparison.layout.basePass) + ' | ' + verdict(comparison.layout.currentPass) + ' |');
  return lines;
}

const stepTitles = {
  'catalog-options': '目录可选单',
  'issue-confirm': '签发正式确认',
  'first-fillable': '首次能填实浇',
  'delivery-booked': '登记确实入账',
  'trace-found': '追溯查到记录',
};

function functionalCompareTable(comparison) {
  const lines = ['| 办理步骤 | 基线 | 当前 |', '| --- | --- | --- |'];
  for (const base of comparison.functional.base) {
    const current = comparison.functional.current.find((row) => row.step === base.step);
    lines.push('| ' + (stepTitles[base.step] ?? base.step) + ' | ' + statusText[base.status] + ' | ' +
      statusText[current?.status ?? 'unknown'] + ' |');
  }
  return lines;
}

export function renderComparison(base, current, comparison) {
  const lines = [];
  lines.push('# 发版对比报告 · ' + comparison.labels.current + ' 对照 ' + comparison.labels.base, '');
  lines.push('## 1. 可比性裁定');
  if (comparison.comparability.comparable) {
    lines.push('- ✅ 业务输入、测量工况、浏览器版本三项一致，阶段数字可直接比较。');
  } else {
    lines.push('- ❌ 以下结果不具可比性：');
    lines.push(...comparison.comparability.reasons.map((reason) => '  - ' + reason));
  }
  const basis = comparison.comparability.basis;
  lines.push('', '| 核对项 | 基线 | 当前 | 一致 |', '| --- | --- | --- | --- |');
  lines.push('| 业务输入指纹 | `' + basis.input.a.slice(0, 16) + '…` | `' +
    basis.input.b.slice(0, 16) + '…` | ' + (basis.input.equal ? '是' : '否') + ' |');
  lines.push('| 工况指纹 | `' + basis.conditions.a.slice(0, 16) + '…` | `' +
    basis.conditions.b.slice(0, 16) + '…` | ' + (basis.conditions.equal ? '是' : '否') + ' |');
  lines.push('| Chromium | ' + basis.chromium.a + ' | ' + basis.chromium.b + ' | ' +
    (basis.chromium.equal ? '是' : '否') + ' |');
  lines.push('| 最末账册指纹 | `' + basis.ledger.a.slice(0, 16) + '…` | `' +
    basis.ledger.b.slice(0, 16) + '…` | ' + (basis.ledger.equal ? '是' : '否') + ' |');
  lines.push('');

  lines.push('## 2. 对比材料是否充分');
  if (comparison.sufficient) {
    lines.push('- ✅ 最末台账相同且两份画像都完成了全部中间办理，可据此判断是哪个版本把值班员挡在登记实浇之前。');
  } else {
    lines.push('- ⚠️ 本次对比材料不够：');
    if (!materialGate(comparison).sameLedger) lines.push('  - 最末台账不一致，业务结果无法对齐。');
    if (!materialGate(comparison).fullFlow) lines.push('  - 至少一份画像缺少完整中间办理（签发/实浇未确认），无法定位卡点。');
  }
  lines.push('');

  lines.push('## 3. 功能办理对照', ...functionalCompareTable(comparison), '');
  lines.push('## 4. 阶段预算对照', ...compareStageTable(comparison), '');

  const warm = warmComparison(base, current);
  lines.push('## 5. 温缓存对照（浏览器复用 vs 实际过网络）');
  lines.push('| 阶段 | 基线网络/复用 | 当前网络/复用 | 基线脚本（网络/复用） | 当前脚本（网络/复用） |',
    '| --- | --- | --- | --- | --- |');
  for (const row of warm) {
    const cur = row.current;
    lines.push('| ' + row.title + ' | ' + row.networkRequests + ' / ' + row.cachedRequests + ' | ' +
      (cur ? cur.networkRequests + ' / ' + cur.cachedRequests : '—') + ' | ' +
      bytes(row.scriptTransfer) + ' / ' + bytes(row.scriptCachedBytes) + ' | ' +
      (cur ? bytes(cur.scriptTransfer) + ' / ' + bytes(cur.scriptCachedBytes) : '—') + ' |');
  }
  lines.push('');

  // 冷启动差异单列：整包把全部脚本压在目录出现前，这是预算窗口外的关键取舍。
  const coldStage = (profile) => profile.cold.attribution.stages.find((s) => s.stage === 'cold-start');
  const coldBase = coldStage(base);
  const coldCurrent = coldStage(current);
  lines.push('## 5b. 冷启动负载对照（目录出现前，预算窗口之外）');
  lines.push('| 画像 | 入口脚本网络传输 | 入口块数 | 入口脚本路径 |',
    '| --- | --- | --- | --- |');
  for (const [name, stage] of [['基线', coldBase], ['当前', coldCurrent]]) {
    lines.push('| ' + name + ' | ' + bytes(stage.scripts.transfer) + ' | ' +
      stage.scripts.requests + ' | ' + stage.scripts.paths.join('、') + ' |');
  }
  lines.push('');

  lines.push('## 6. 跨操作请求对照');
  const crossBase = base.cold.attribution.stages.flatMap((s) => s.crossStage);
  const crossCurrent = current.cold.attribution.stages.flatMap((s) => s.crossStage);
  if (!crossBase.length && !crossCurrent.length) {
    lines.push('- 两份画像均无跨越两个操作的请求。');
  } else {
    lines.push('| 画像 | 方法 | 资源 | 起 → 止 | 传输 | 办理号 |',
      '| --- | --- | --- | --- | --- | --- |');
    for (const [name, list] of [['基线', crossBase], ['当前', crossCurrent]]) {
      for (const row of list) {
        lines.push('| ' + name + ' | ' + row.method + ' | ' + row.path + row.query + ' | ' +
          (row.startStage ?? '—') + ' → ' + (row.endStage ?? '—') + ' | ' +
          bytes(row.transferSize) + ' | ' + (row.request ?? '—') + ' |');
      }
    }
  }
  lines.push('');

  lines.push('## 7. 韧性探针对照');
  lines.push('| 探针 | 基线结论 | 当前结论 |', '| --- | --- | --- |');
  for (const probe of base.probes) {
    const other = current.probes.find((row) => row.id === probe.id);
    lines.push('| ' + probe.title + ' | ' + (statusText[probe.conclusion] ?? probe.conclusion) +
      ' | ' + (other ? (statusText[other.conclusion] ?? other.conclusion) : '未运行') + ' |');
  }
  lines.push('');
  return lines.join('\n');
}

function materialGate(comparison) {
  return comparison.material;
}
