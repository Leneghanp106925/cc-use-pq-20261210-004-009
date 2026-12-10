// 发版测量的固定工况。任何一次发布画像都必须在同一组条件下取得，
// 否则对比报告会把对应阶段判为“工况不同、不可比”。
export const conditions = Object.freeze({
  viewport: Object.freeze({ width: 390, height: 844 }),
  isMobile: true,
  hasTouch: true,
  network: Object.freeze({
    offline: false,
    latencyMs: 50,
    downloadBytesPerSecond: 720000,
    uploadBytesPerSecond: 270000,
  }),
  cpuThrottlingRate: 3,
  cache: 'cold',
});

// 各办理窗口的独立预算。传输预算按“窗口内完成响应”的资源统计，
// 跨越两个操作的请求单独列在 crossStage 里，不计入任一窗口的预算。
export const budgets = Object.freeze([
  Object.freeze({
    stage: 'catalog-to-options',
    title: '冷缓存：目录到可选单',
    basis: '打开目录（/）到记录页可选单可用',
    limits: Object.freeze({ scriptTransferBytes: 8500 }),
  }),
  Object.freeze({
    stage: 'ledger-to-fillable',
    title: '台账打开到首次可填实浇',
    basis: '进入作业台账到实浇输入框可填写',
    limits: Object.freeze({
      scriptAndApiTransferBytes: 11500,
      fillableMs: 650,
    }),
  }),
]);

// 全程布局位移上限（按窗口分别计算，另给全程峰值）。
export const layoutShiftLimit = 0.1;

// 工具只接受这一版真实 Chromium，路径可用 CHROMIUM_PATH 覆盖，
// 但覆盖后仍要核对浏览器自报版本，避免发布员误用到别的内核。
export const requiredChromium = Object.freeze({
  major: 141,
  full: '141.0.7390.37',
});

export function conditionFingerprint() {
  return JSON.stringify(conditions);
}
