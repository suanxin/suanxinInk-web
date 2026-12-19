# 算心墨迹 Web — 桌面端元素全量复刻交付报告（G01–G12 / R01–R16）

> 对照规范：`docs/web-element-replication.md`  
> 分支：`dev/sdk-v1`  
> 验收结果：单元测试 **54/54** 全通过；Playwright Chromium 端到端验收（`verify-p3` ~ `verify-p8` + `verify-replication`）**7/7** 全通过，**0 控制台错误 / 0 页面异常**。

---

## 一、G01–G12 能力状态矩阵（规范第 11.3 节）

| 编号 | 图元 / 能力 | SDK 白板 (`sdk-demo.html` / `board.html`) | 扩展侧边栏白板 (`sidepanel.html`) | 网页透明批注层 (`SegmentedAnnotationLayer`) | WebCard 卡片局部层 | 备注（Web 端有意工程权衡） |
|---|---|---|---|---|---|---|
| **G01** | 手绘笔 / 荧光笔 / 橡皮 / 激光 / 临时笔 / 停顿规整 | **已实现** | **已实现** | **已实现**（笔/荧光/橡皮/激光） | **已实现**（局部笔/橡皮） | 停顿 300ms 规整 5 类图形默认关闭，通过工具栏「智能图形」显式开关，避免手写代码/公式误触发；临时笔 1.8s 保持 + 0.4s 淡出。 |
| **G02** | 矩形 (`rect`) + 自适应圆角 + 45° 排线 + 绑定文字 | **已实现** | **已实现** | **已实现**（跨分带同种子 + 45° 排线 + 整图橡皮） | 不适用 | 网页层支持整图橡皮、独立撤销与持久化；复杂多选与原位文字编辑集中在白板层。 |
| **G03** | 菱形 (`diamond`) + 精确曼哈顿命中 + 排线 + 绑定文字 | **已实现** | **已实现** | **已实现**（跨分带同种子 + 45° 排线） | 不适用 | 外接框四角空白区不误命中。 |
| **G04** | 椭圆 (`ellipse`) + 周长双笔手绘 + 精确锚点 + 排线 | **已实现** | **已实现** | **已实现**（跨分带同种子 + 45° 排线） | 不适用 | 精确椭圆边界交点公式（R04 实测 `(84.85, 21.21)`）。 |
| **G05** | 直线 / 箭头 / 二次贝塞尔弧线 / 直角折线 / 吸附 / 边权 | **已实现** | **已实现** | **已实现**（直线与箭头） | 不适用 | 白板支持 3 手柄（起/终/中点拖弧、双击拉直、5px 吸附回直）、4 连接点拖出、节点跟随与克隆拓扑重映射。 |
| **G06** | 一维数组 (`array`) 拖拽横纵向创建 + 外部下标 + 原位编辑 | **已实现** | **已实现** | 不适用（白板专属） | 不适用 | 支持向左/向上反向拖拽创建（R06）、`#EB3333` 外部下标、0/1 起始切换、Tab/Enter/方向键连续录格。 |
| **G07** | 图论节点 (`graph-node`) 自动递增编号 + 重置 + 吸附 | **已实现** | **已实现** | 不适用（白板专属） | 不适用 | 半径 22 深色填充 + 白色粗体标签，支持双击原位改标签与 `Shift+N` 重置编号。 |
| **G08** | 二维矩阵 (`matrix`) 拖拽创建 + 行列表头 + 格内数值渲染 | **已实现** | **已实现** | 不适用（白板专属） | 不适用 | 修复旧版不渲染单元格内容问题，保留 `"27"`、`"0"`、`"01"` 等原样字符串（R07），支持 Tab/Shift+Tab/Enter/方向键跳转。 |
| **G09** | 图片 (`image`) 80% 宽高适配粘贴 + 分层锁定置底 | **已实现** | **已实现** | 不适用（白板专属） | 不适用 | 分层锁定：未锁对象优先命中，框选跳过锁定项，清空页面保留锁定底图，单击空白底图可轻量选中解锁。 |
| **G10** | 步骤徽章 (`step-badge`) 自动递增编号 + 白圈高亮 | **已实现** | **已实现** | 不适用（白板专属） | 不适用 | 半径 17 彩色填充 + 2px 白环，双击原位修改非负整数。 |
| **G11** | 独立文字 (`text`) + 绑定文字 (`boundText`) 原位编辑器 | **已实现** | **已实现** | 不适用（白板专属） | 不适用 | DOM `<textarea>`/`<input>` 原位编辑，完整 `compositionstart`/`compositionend` 中文 IME 护栏（R08），不触发全局快捷键。 |
| **G12** | 网页卡片 (`web-card`) 44px 胶囊顶栏 + 卡片局部批注 | **已实现** | **已实现** | 不适用（白板专属） | **已实现** | 聚焦可内嵌/同源互动课件（支持前后进/刷新/地址栏/局部按 URL 批注/展开还原/新标签页打开）；第三方受 X-Frame-Options/CSP 限制的站点优雅回退静态卡片并提供新标签页打开。 |

---

## 二、R01–R16 回归用例验证清单

| 用例 | 验证内容 | 覆盖测试 | 结果 |
|---|---|---|---|
| **R01** | 对角箭头外接框空白角点击不误选 | `tests/element-replication.test.js` | PASS |
| **R02** | 直线单击不生成 0 长度残影；纯水平/纯垂直线正常保留 | `verify-replication.mjs` (Task B) | PASS |
| **R03** | 直线中点拖弧 `control = 2M - 0.5(S+E)` 与拉直恢复 | `tests/element-replication.test.js` | PASS |
| **R04** | 椭圆/菱形/图节点精确边界锚点交点 | `tests/element-replication.test.js` | PASS |
| **R05** | 反向对角箭头拖起点时终点与箭头方向不反转 | `src/sdk/whiteboard.js` + `shapes.js` | PASS |
| **R06** | 数组向左拖 260 生成 5 格横向、向上拖 176 生成 4 格纵向 | `tests/element-replication.test.js` | PASS |
| **R07** | 2×3 矩阵录入 `"27"`/`"0"`/`"01"` 与 Tab/Enter 连续跳格 | `tests/element-replication.test.js` + `verify-replication.mjs` | PASS |
| **R08** | 中文输入法 `compositionstart` 期间 Enter 不提交/不误触快捷键 | `verify-replication.mjs` (Task A) | PASS |
| **R09** | 克隆节点 A + 边 `A->B` 时局部重映射/外部解绑，全选克隆两端重映射 | `tests/element-replication.test.js` + `verify-replication.mjs` | PASS |
| **R10** | 锁定底图后前景操作不误拖；清空未锁定保留底图；撤销恢复 | `tests/element-replication.test.js` + `verify-replication.mjs` | PASS |
| **R11** | URL A 锁板切 URL B：网页批注归 B，白板归 A | `tests/element-replication.test.js` + `verify-p4.mjs` | PASS |
| **R12** | 网页层跨 1024px 分带绘制矩形 + 整图橡皮删除 + 撤销恢复 | `tests/element-replication.test.js` + `verify-replication.mjs` | PASS |
| **R13** | 拖拽中途 `pointercancel` 无残留并恢复原位 | `verify-replication.mjs` (Task C) | PASS |
| **R14** | 混合多选（笔迹 + 图节点）整体移动后 **1 次** `Ctrl+Z` 完整撤销 | `verify-replication.mjs` (Task C) | PASS |
| **R15** | 临时笔 1.8s 保持 + 0.4s 淡出到期清理，不污染持久层 | `tests/element-replication.test.js` | PASS |
| **R16** | 旧版数组/矩阵/箭头迁移幂等，二次保存无重复 22px 偏移 | `tests/element-replication.test.js` | PASS |

---

## 三、新增与升级模块架构

- `src/sdk/shapes.js`：G02–G12 全部图元工厂、手绘/排线/圆角/双笔渲染器、精确命中测试、精确锚点交点与幂等迁移。
- `src/sdk/connectors.js`：端点吸附目标搜索、移动跟随重算、删除解绑与克隆拓扑重映射。
- `src/sdk/selection.js`：跨 `strokes/shapes/images` 统一多选、框选、8 缩放手柄 + 3 线手柄 + 4 连接点、分层锁定与原地删除/清空。
- `src/sdk/inline-editor.js`：原位 DOM 文本编辑器（含 CJK IME 护栏）与数组/矩阵单元格键盘导航。
- `src/sdk/ink-recognizer.js`：手绘停顿 300ms 5 类图形识别器与临时墨迹 TTL 管理器。
- `src/sdk/web-card.js`：44px 胶囊顶栏可交互网页卡片控制器（含单激活约束、按 URL 局部批注与过期 onload 守卫）。
- `src/p3/band-layer.js`、`src/sdk/storage.js`、`src/sdk/backup.js`、`src/sdk/whiteboard.js`、`src/sdk/toolbar.js`、`src/sdk/index.js`：全链路集成与原子提交。
- `extension/sidepanel.html`、`extension/sidepanel.js`、`extension/content-main.js`、`scripts/build-extension.mjs`：Chrome MV3 扩展同步升级，并已打包至 `dist/suanxin-ink-extension-v0.1.0.zip`（18 个共享模块）。
