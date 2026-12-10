#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { profile } from './profile.js';
import { compareProfiles } from './compare.js';
import { renderComparison, renderProfile } from './report.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else { args[key] = next; index += 1; }
    } else {
      args._.push(token);
    }
  }
  return args;
}

async function runProfile(args) {
  const mode = args.mode;
  if (!['split', 'single'].includes(mode)) {
    throw new Error('profile 需要 --mode split|single（拆包/整包）');
  }
  const label = args.label ?? mode;
  const out = resolve(args.out ?? 'var/release');
  await mkdir(out, { recursive: true });
  const work = await mkdtemp(join(tmpdir(), 'hill-release-'));
  try {
    const result = await profile({
      label, folder: work, mode, runResilience: args.probes !== 'false',
    });
    const jsonPath = join(out, 'profile-' + label + '.json');
    const mdPath = join(out, 'profile-' + label + '.md');
    await writeFile(jsonPath, JSON.stringify(result, null, 2));
    await writeFile(mdPath, renderProfile(result));
    console.log('画像已写入：');
    console.log('  ' + jsonPath);
    console.log('  ' + mdPath);
    console.log('预算总评：' + (result.budgets.pass ? '通过' : '存在超预算阶段') +
      '；功能办理：' + (result.functional.confirmed ? '五项齐全' : '存在未确认步骤'));
    return result;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function load(input) {
  return JSON.parse(await readFile(resolve(input), 'utf8'));
}

async function runCompare(args) {
  if (!args.base || !args.current) {
    throw new Error('compare 需要 --base 与 --current 指向两份画像 JSON');
  }
  const base = await load(args.base);
  const current = await load(args.current);
  const comparison = compareProfiles(base, current);
  const out = resolve(args.out ?? 'var/release');
  await mkdir(out, { recursive: true });
  const name = 'compare-' + current.label + '-vs-' + base.label;
  const jsonPath = join(out, name + '.json');
  const mdPath = join(out, name + '.md');
  await writeFile(jsonPath, JSON.stringify(comparison, null, 2));
  await writeFile(mdPath, renderComparison(base, current, comparison));
  console.log('对比报告已写入：');
  console.log('  ' + jsonPath);
  console.log('  ' + mdPath);
  if (!comparison.comparability.comparable) {
    console.log('可比性：不可比 — ' + comparison.comparability.reasons.join('；'));
  }
  if (!comparison.sufficient) console.log('材料充分性：不足，见报告第 2 节');
}

const args = parseArgs(process.argv.slice(2));
const command = args._[0];
try {
  if (command === 'profile') await runProfile(args);
  else if (command === 'compare') await runCompare(args);
  else {
    console.log('用法：');
    console.log('  node lab/release/cli.js profile --label <标签> --mode split|single [--out 目录] [--probes false]');
    console.log('  node lab/release/cli.js compare --base <画像.json> --current <画像.json> [--out 目录]');
    process.exitCode = 1;
  }
} catch (error) {
  console.error('发版工具执行失败：' + (error?.message ?? error));
  process.exitCode = 1;
}
