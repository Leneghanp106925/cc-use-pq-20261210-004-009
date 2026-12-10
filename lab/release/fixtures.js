import { createHash } from 'node:crypto';

// 固定业务输入：两份生产产物只有在同一组种子和同一台时钟上跑，
// 阶段数字才具可比性。种子内容本身会进入账册指纹，写进每份画像。
export const seedObservations = Object.freeze([
  Object.freeze({
    plot: 'terrace', at: '2026-12-01T08:55:00.000Z',
    sampled: 10, alive: 8, moisture: 12, symptoms: 4,
    observer: '巡山甲', note: '松针出现成片病斑',
  }),
  Object.freeze({
    plot: 'grove', at: '2026-11-25T08:55:00.000Z',
    sampled: 10, alive: 6, moisture: 7, symptoms: 0,
    observer: '巡山甲', note: '巡查已间隔数日',
  }),
  // 青石岭紧急补水：侧柏 48 株、存活 8/10、湿度 11%，
  // 推算配水 min(3×ceil(48×0.8),180)=117 升，是正式派工的唯一可服务样地。
  Object.freeze({
    plot: 'ridge', at: '2026-12-01T09:10:00.000Z',
    sampled: 10, alive: 8, moisture: 11, symptoms: 0,
    observer: '巡山甲', note: '土层干裂，申请紧急补水',
  }),
]);

// 画像主流程使用的固定时钟。签发时刻固定，保证不同构建上的
// 派工依据、库存与正式订单内容完全一致。
export const clock = Object.freeze({
  start: '2026-12-01T10:00:00.000Z',
  issued: '2026-12-01T10:04:00.000Z',
  watered: '2026-12-01T10:06:00.000Z',
});

// 浏览器里提交的正式办理内容（办理号由页面生成，这里固定输入）。
export const crewName = '西坡作业班';
export const deliveryNote = '按实浇量结算';
export const deliveryAt = '2026-12-01T10:05';

export function seedBook(book) {
  for (const row of seedObservations) book.perform('observe', 'seed-' + row.plot, { ...row });
}

// 稳定序列化：对象键排序，冻结数组顺序，使指纹只取决于业务内容。
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

export function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

// 业务输入指纹：种子 + 时钟 + 正式提交内容。
export function inputFingerprint() {
  return fingerprint({ seedObservations, clock, crewName, deliveryNote, deliveryAt });
}

// 账册状态指纹：对账册快照取哈希，用来回答“两份产物的最末台账是否相同”。
export function ledgerFingerprint(book) {
  return fingerprint(book.snapshot());
}
