import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from '../bundle.js';
import { launch, newMeasuredContext } from './capture.js';
import { attribute, layoutWindows } from './stages.js';
import { judgeFunctional, judgeLayout, judgeStages } from './verdict.js';
import { conditions, conditionFingerprint, requiredChromium } from './conditions.js';
import { inputFingerprint, ledgerFingerprint } from './fixtures.js';
import { serve } from './serve.js';
import {
  coldFlow, probeDeliverySwallowed, probeIssueDropped, probeIssueSwallowed,
  probeNoTransaction, probeStaleIssue, warmFlow,
} from './scenario.js';

async function hashFile(path) {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

async function buildIdentity(folder, mode) {
  const manifest = await build(folder, mode);
  const chunks = [];
  for (const chunk of manifest.chunks) {
    chunks.push({
      path: chunk.path,
      bytes: chunk.bytes,
      brotli: chunk.brotli,
      entry: chunk.entry,
      sha256: await hashFile(join(folder, chunk.path)),
      sources: chunk.sources,
    });
  }
  return {
    mode,
    manifestHash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'),
    indexHash: await hashFile(join(folder, 'index.html')),
    cssHash: await hashFile(join(folder, 'field.css')),
    chunks,
  };
}

async function runProbes(browser, folder) {
  const cases = [
    probeIssueSwallowed, probeIssueDropped,
    probeDeliverySwallowed, probeStaleIssue, probeNoTransaction,
  ];
  const results = [];
  for (const probe of cases) {
    const harness = await serve(folder);
    const ctx = await newMeasuredContext(browser, { cold: true });
    try {
      const result = await probe(ctx, harness);
      results.push(result);
    } finally {
      await ctx.close();
      await harness.close();
    }
  }
  return results;
}

// 对一份生产产物生成完整发版画像。label 由发布员指定（构建方式或版本号），
// folder 是该产物的输出目录。
export async function profile({ label, folder, mode, runResilience = true }) {
  const startedAt = new Date().toISOString();
  const { browser, version, executablePath } = await launch();
  try {
    const identity = await buildIdentity(folder, mode);
    const harness = await serve(folder);
    let cold;
    let pageErrors = [];
    let warmCollection = null;
    let warmAttribution = null;
    let ledger;
    let traceCsv = null;
    try {
      const coldCtx = await newMeasuredContext(browser, { cold: true });
      try {
        cold = await coldFlow(coldCtx, harness);
        pageErrors = [...coldCtx.errors];

        // 温缓存重开必须复用同一上下文，浏览器才能命中冷流程留下的缓存。
        const warmCtx = await coldCtx.newPage();
        try {
          warmCollection = await warmFlow(warmCtx, harness);
          warmAttribution = attribute(warmCollection);
        } finally {
          await warmCtx.close();
        }
      } finally {
        await coldCtx.close();
      }

      ledger = { fingerprint: ledgerFingerprint(harness.book), snapshot: harness.book.snapshot() };
      traceCsv = await (await fetch(harness.origin + '/api/trace.csv?plot=ridge')).text();
    } finally {
      await harness.close();
    }

    const attributed = attribute(cold.collection);
    const layout = layoutWindows(cold.collection.shifts, cold.collection.marks);
    const functional = judgeFunctional({
      options: cold.options,
      issue: cold.issue,
      fillable: cold.fillableEvidence,
      delivery: cold.delivery,
      trace: cold.trace,
    });
    const stageVerdicts = judgeStages(attributed, { fillableMs: cold.fillableMs });
    const layoutVerdict = judgeLayout(layout);

    const probes = runResilience ? await runProbes(browser, folder) : [];

    return {
      schema: 'hill-release-profile/v1',
      label,
      startedAt,
      finishedAt: new Date().toISOString(),
      chromium: { full: requiredChromium.full, reported: version, executablePath },
      conditions: { ...conditions, fingerprint: conditionFingerprint() },
      input: { fingerprint: inputFingerprint() },
      build: identity,
      ledger,
      traceCsvSha256: createHash('sha256').update(traceCsv).digest('hex'),
      functional,
      budgets: {
        stages: stageVerdicts,
        layout: layoutVerdict,
        pass: stageVerdicts.every((stage) => stage.pass) && layoutVerdict.pass,
      },
      cold: {
        fillableMs: cold.fillableMs,
        screen: cold.collection.screen,
        pageErrors,
        attribution: attributed,
      },
      warm: warmCollection ? {
        screen: warmCollection.screen,
        attribution: warmAttribution,
      } : null,
      probes,
    };
  } finally {
    await browser.close();
  }
}
