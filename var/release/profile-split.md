# 发版画像 · split

生成时间：2026-12-10T00:54:38.660Z → 2026-12-10T00:54:46.193Z

## 1. 构建、浏览器与账册身份
- 画像标签：`split`
- 浏览器：真实 Chromium 141.0.7390.37（自报 141.0.7390.37；/ms-playwright/chromium-1194/chrome-linux/chrome）
- 工况指纹：`{"viewport":{"wi…`（390×844，移动触摸，冷缓存，延迟 50ms，下行 720000 B/s，上行 270000 B/s，CPU ×3）
- 业务输入指纹：`babed5601325a470…`
- 构建方式：split；index.html `d76f30ed9b81`；field.css `70820610f514`；manifest `b3ef9ba27190`
- 账册快照指纹：`243c1c41552520dd…`
- 追溯 CSV 哈希：`eb7f39d9ca0d239d…`

构建产物分块（可按路径与哈希复核到同一个构建）：
| 资源 | 入口 | 原始字节 | Brotli | sha256 | 来源模块 |
| --- | --- | --- | --- | --- | --- |
| /assets/main-2647f877.js | 是 | 6,510 | 2,196 | `2a1dc1c7458d8959…` | field/main.js, field/ui.js |
| /assets/record-d2a0033b.js | 否 | 5,599 | 1,911 | `af2623fb4f284f19…` | field/outbox.js, field/record.js |
| /assets/dispatch-ab70077d.js | 否 | 2,739 | 1,075 | `21293e1448f35cbd…` | field/dispatch.js |
| /assets/ledger-29519684.js | 否 | 5,824 | 1,966 | `bd51912ed0d1198a…` | field/ledger.js, field/timeline.js |
| /assets/terrain-c6efb407.js | 否 | 6,179 | 2,198 | `8064fed714df3963…` | field/graphics.js, field/terrain.js |

## 2. 功能办理证明
| 办理步骤 | 结论 | 正式订单/办理号 | 说明 | 另一位发布员的独立核实路径 |
| --- | --- | --- | --- | --- |
| 目录可选单 | 已确认 | — | 记录页样地可选单渲染，含 6 个样地 | 浏览器页面 /?view=record 的“样地”选择框；GET /api/overview |
| 签发正式确认 | 已确认 | 派工 #1；办理号 field-e25a6de2-ffa5-43e4-a335-d0edac37cf52 | 派工 #1 已签发，状态 issued，重开后仍在待出水列表 | GET /api/orders?status=issued 中派工 #1；办理号 field-e25a6de2-ffa5-43e4-a335-d0edac37cf52 |
| 首次能填实浇 | 已确认 | 派工 #1 | 派工 #1 的实浇输入框可填写 | 浏览器页面 /?view=ledger 中 [data-order-status="issued"] 表单 |
| 登记确实入账 | 已确认 | 派工 #1；办理号 field-1bc38649-33de-49e5-bb67-8dd273f48dfc | 派工 #1 状态变为 watered，实浇明细已入账 | GET /api/orders 中派工 #1 状态 watered 及 delivery 明细；办理号 field-1bc38649-33de-49e5-bb67-8dd273f48dfc |
| 追溯查到记录 | 已确认 | 派工 #1 | 追溯中查到派工 #1 的实浇 100 升 | GET /api/trace?plot=ridge 与 /api/trace.csv?plot=ridge 中的实浇事件 |

### 办理总评
- 五项办理全部确认：目录可选单、签发正式确认、首次能填实浇、登记确实入账、追溯查到记录

## 3. 分阶段预算判断（冷缓存）
| 阶段 | 预算项 | 上限 | 实测 | 判断 |
| --- | --- | --- | --- | --- |
| 冷缓存：目录到可选单 | 脚本传输（冷缓存，窗口内完成响应） | 8,500 bytes | 5,899 bytes | ✅ 通过 |
| 冷缓存：目录到可选单 | 窗口请求数（网络/缓存复用） | — | 2 / 0 | 跨操作请求 0 条 |
| 台账打开到首次可填实浇 | 脚本与接口新增传输（窗口内完成响应） | 11,500 bytes | 9,035 bytes | ✅ 通过 |
| 台账打开到首次可填实浇 | 首次可填写实浇耗时 | 650 ms | 194 ms | ✅ 通过 |
| 台账打开到首次可填实浇 | 窗口请求数（网络/缓存复用） | — | 4 / 0 | 跨操作请求 0 条 |
| 全程布局位移 CLS | 峰值 | 0.1 | 0 | ✅ 通过 |

### 各阶段请求与跨操作归属
| 类型 | 方法 | 资源 | 归属窗口 | 传输 | 状态 | 办理号 |
| --- | --- | --- | --- | --- | --- | --- |
| 样式 | GET | /field.css | 冷启动：文档与入口块（目录出现前） | 2,968 B | 200 | — |
| 脚本 | GET | /assets/main-2647f877.js | 冷启动：文档与入口块（目录出现前） | 6,810 B | 200 | — |
| 接口 | GET | /api/overview | 冷启动：文档与入口块（目录出现前） | 2,359 B | 200 | — |
| 其他 | GET | /favicon.ico | 冷启动：文档与入口块（目录出现前） | 343 B | 404 | — |
| 脚本 | GET | /assets/record-d2a0033b.js | 目录到可选单 | 5,899 B | 200 | — |
| 接口 | GET | /api/overview | 目录到可选单 | 2,359 B | 200 | — |
| 脚本 | GET | /assets/dispatch-ab70077d.js | 派工预览（方案与水量读数） | 3,039 B | 200 | — |
| 接口 | GET | /api/layout | 派工预览（方案与水量读数） | 1,486 B | 200 | — |
| 接口 | GET | /api/plan?station=west | 派工预览（方案与水量读数） | 992 B | 200 | — |
| 接口 | POST | /api/write/issue | 签发正式确认 | 725 B | 201 | field-e25a6de2-ffa5-43e4-a335-d0edac37cf52 |
| 接口 | GET | /api/layout | 签发正式确认 | 1,486 B | 200 | — |
| 接口 | GET | /api/plan?station=west | 签发正式确认 | 812 B | 200 | — |
| 脚本 | GET | /assets/ledger-29519684.js | 打开台账到首次可填实浇 | 6,124 B | 200 | — |
| 接口 | GET | /api/orders | 打开台账到首次可填实浇 | 730 B | 200 | — |
| 接口 | GET | /api/layout | 打开台账到首次可填实浇 | 1,486 B | 200 | — |
| 接口 | GET | /api/trace?plot=ridge | 打开台账到首次可填实浇 | 695 B | 200 | — |
| 接口 | POST | /api/write/deliver | 登记实浇确实入账 | 826 B | 201 | field-1bc38649-33de-49e5-bb67-8dd273f48dfc |
| 接口 | GET | /api/orders | 登记实浇确实入账 | 831 B | 200 | — |
| 接口 | GET | /api/layout | 登记实浇确实入账 | 1,486 B | 200 | — |
| 接口 | GET | /api/trace?plot=ridge | 登记实浇确实入账 | 841 B | 200 | — |
| 接口 | GET | /api/trace?plot=ridge | 追溯查到记录 | 841 B | 200 | — |

### 布局位移分阶段
| 标记 | CLS |
| --- | --- |
| nav:home | 0 |
| record:options | 0 |
| nav:dispatch | 0 |
| dispatch:ready | 0 |
| dispatch:reloaded | 0 |
| nav:ledger | 0 |
| ledger:fillable | 0 |
| ledger:watered | 0 |
| nav:trace | 0 |
| trace:ready | 0 |

## 4. 温缓存重开（同一正式订单）
| 阶段 | 过网络请求 | 缓存复用请求 | 脚本网络传输 | 脚本缓存复用 | 接口网络传输 |
| --- | --- | --- | --- | --- | --- |
| 冷启动：文档与入口块（目录出现前） | 2 | 1 | 0 B | 6,510 B | 2,361 B |
| 目录到可选单 | 1 | 1 | 0 B | 5,599 B | 2,361 B |
| 派工预览（方案与水量读数） | 2 | 0 | 0 B | 0 B | 2,298 B |
| 签发正式确认 | 0 | 0 | 0 B | 0 B | 0 B |
| 打开台账到首次可填实浇 | 3 | 0 | 0 B | 0 B | 3,158 B |
| 登记实浇确实入账 | 0 | 0 | 0 B | 0 B | 0 B |
| 追溯查到记录 | 0 | 0 | 0 B | 0 B | 0 B |

## 5. 旧页与无回执韧性探针
| 探针 | 回执情况 | 重开核实 | 结论 |
| --- | --- | --- | --- |
| 签发受理后未收到回执（服务器已办理） | 页面未抛错 | 台账状态 issued，可填表单 1 | 重开可核实为已生效：重开台账找到已生效派工 #1，办理号 field-fd2560a0-c16d-4f5c-a6e9-e32ab7f45213 |
| 签发请求未送达（受理前中断） | 页面未抛错 | 台账状态 空，可填表单 0 | 确认未生效，可重办：服务器无派工记录，重开无可办派工，确认未生效，可重新签发 |
| 实浇登记受理后未收到回执（服务器已办理） | 页面未抛错 | 台账状态 watered，可填表单 0 | 重开可核实为已生效：重开台账找到已入账实浇，派工 #1 状态 watered，办理号 field-f86ca8d1-4d5d-4430-a1a5-eb21bd2ef78f |
| 返回旧页用过期依据签发 | — | 巡查或水量已变化，请重新核对 | 已被正式驳回：服务器以 409 stale 正式驳回旧依据（办理号 field-e13ac4ba-b92f-4a54-8e7c-f5764ab74057），原派工 #1 不受影响 |
| 只打开台账、无正式办理的对照 | — | — | 材料不足：没有任何签发或实浇办理，最末台账即便结构一致也不能作为功能对比依据 |
