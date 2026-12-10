import { comparability } from './verdict.js';

function delta(current, base) {
  return { current, base, diff: current - base };
}

// 只有两份画像都跑完整主流程、且最末台账相同时，才允许比较中间办理。
function materialSufficient(a, b) {
  const noTransaction = (profile) => profile.probes?.some((probe) => probe.id === 'no-transaction');
  return {
    sameLedger: a.ledger.fingerprint === b.ledger.fingerprint,
    fullFlow: a.functional.confirmed && b.functional.confirmed,
    // no-transaction 是独立探针画像；主画像若缺办理证明则材料不足。
    polluted: Boolean(noTransaction(a) || noTransaction(b)),
  };
}

export function compareProfiles(base, current) {
  const compare = comparability(base, current);
  const material = materialSufficient(base, current);
  const stageRows = base.budgets.stages.map((baseStage) => {
    const currentStage = current.budgets.stages.find((row) => row.stage === baseStage.stage);
    if (!currentStage) return { stage: baseStage.stage, missing: true };
    return {
      stage: baseStage.stage,
      title: baseStage.title,
      pass: { base: baseStage.pass, current: currentStage.pass },
      elapsedMs: delta(currentStage.elapsedMs, baseStage.elapsedMs),
      checks: baseStage.checks.map((baseCheck) => {
        const currentCheck = currentStage.checks.find((row) => row.name === baseCheck.name);
        return {
          name: baseCheck.name,
          unit: baseCheck.unit,
          limit: baseCheck.limit,
          base: baseCheck.actual,
          current: currentCheck?.actual ?? null,
          diff: currentCheck ? currentCheck.actual - baseCheck.actual : null,
          basePass: baseCheck.pass,
          currentPass: currentCheck?.pass ?? false,
        };
      }),
      crossStage: {
        base: baseStage.crossStageRequests,
        current: currentStage.crossStageRequests,
      },
    };
  });

  const warmRows = null;
  return {
    schema: 'hill-release-comparison/v1',
    labels: { base: base.label, current: current.label },
    comparability: compare,
    material,
    sufficient: compare.comparable && material.sameLedger && material.fullFlow,
    stageRows,
    layout: {
      limit: base.budgets.layout.limit,
      base: base.budgets.layout.overall,
      current: current.budgets.layout.overall,
      basePass: base.budgets.layout.pass,
      currentPass: current.budgets.layout.pass,
    },
    functional: {
      base: base.functional.items.map((item) => ({ step: item.step, status: item.status })),
      current: current.functional.items.map((item) => ({ step: item.step, status: item.status })),
    },
    warmRows,
  };
}

// 温缓存对比：把两份画像的温缓存阶段里“浏览器复用 / 实际过网络”的资源分行。
export function warmComparison(base, current) {
  const pick = (profile) => profile.warm?.attribution?.stages.map((stage) => ({
    stage: stage.stage,
    title: stage.title,
    networkRequests: stage.networkRequests,
    cachedRequests: stage.cachedRequests,
    scriptTransfer: stage.scripts.transfer,
    scriptCachedBytes: stage.scripts.cachedBytes,
    apiTransfer: stage.api.transfer,
    scriptPaths: stage.scripts.paths,
    crossStage: stage.crossStage.map((row) => ({
      method: row.method, path: row.path, startStage: row.startStage, endStage: row.endStage,
      transferSize: row.transferSize,
    })),
  })) ?? [];
  const baseRows = pick(base);
  const currentRows = pick(current);
  return baseRows.map((row) => ({
    ...row,
    current: currentRows.find((candidate) => candidate.stage === row.stage) ?? null,
  }));
}
