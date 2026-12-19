# P7 通用学科与算法教学进阶能力交付报告

## 1. 本次交付范围
1. **标准几何与手绘质感渲染（`src/sdk/shapes.js`）**
   - 支持 `line`（直线）、`arrow`（箭头）、`rect`（矩形）、`ellipse`（椭圆）拖拽绘制，以及 `text`（文字标注）插入。
   - 零外部依赖实现确定性 **Rough 手绘微抖动渲染**（基于图形 `id` 的 FNV-1a 哈希种子 + `mulberry32` 伪随机，重绘零闪烁）。
   - 绘制时按住 `Shift` 支持水平/垂直/45° 直线箭头锁定与正方形/正圆锁定。
   - 在 `browse`（浏览/选图）模式下支持图形选中、拖拽平移、四角句柄缩放及 `Delete`/`Backspace` 删除，完整接入多页 Undo/Redo 与 IndexedDB 持久化。
2. **算法与通用学科教学图元**
   - **数组图元（`+数组`）**：自动绘制带下标行（`0..N-1`）与单元格的数组结构。
   - **DP 矩阵图元（`+矩阵`）**：默认 4×5 带行列编号网格，适合动态规划状态转移板书。
   - **图节点图元（`+节点`）**：圆圈节点自动递增编号（`1, 2, 3...`），配合箭头工具快速绘制树/图结构。
3. **5 套白板纸张背景模板（`PAPER_TEMPLATES`）**
   - `dot`（点阵纸）、`grid`（方格纸）、`ruled`（横线纸）、`blank`（纯白纸）、`chalkboard`（护眼黑板）。
   - 纸张模板随白板页面独立保存，并同步写入高清 PNG 导出与 JSON 备份恢复。
4. **Shadow DOM 悬浮课堂倒计时（`src/sdk/timer.js`）**
   - `ClassroomTimer` 独立挂载在 Shadow DOM，支持 `1 / 3 / 5 / 10 分钟` 快捷预设、开始/暂停/重置及归零红色闪烁提醒，支持在直播/授课中随时显隐。
5. **Chrome 插件同步与自定义 Web Component 滚动修复**
   - 修复 `extension/scroll-target.js`：先通过 `document.elementsFromPoint(vw/2, vh/2)` 从视口中心向上穿透查找真实滚动容器，再兜底扫描全 DOM（`*`），彻底解决 Gemini 等 Angular / Web Component 网站（如 `<infinite-scroller>`、`<mat-sidenav-content>`）批注不跟滚、滚轮失效问题。
   - `extension/sidepanel.html` 与 `extension/sidepanel.js` 同步接入 P7 几何工具（箭头/矩形/椭圆）、算法图元（`+数组`/`+矩阵`/`+节点`）与纸底切换，`npm run build:ext` 同步 13 个共享核心模块。

## 2. 自动化验证结果
- **单元测试（`npm test`）**：`41/41` 全部通过（含 `tests/p7-primitives.test.js`）。
- **浏览器 E2E 回归验证（无头 Chromium，全部 `consoleErrors: []`）**：
  - `experiments/p3/verify-p3.mjs`：通过
  - `experiments/p4/verify-p4.mjs`：通过
  - `experiments/p5/verify-p5.mjs`：通过
  - `experiments/p6/verify-p6.mjs`：通过
  - `experiments/p7/verify-p7.mjs`：通过
    - 写入 `array`、`matrix`、`graph-node`、`rect`、`arrow` 共 5 个图元，切换 `chalkboard` 模板，导出 PNG `61,205` 字节，JSON 备份完整保留 `shapes` 与 `paperTemplate`，删除与 Undo 恢复正常。
    - 自定义 Web Component 滚动容器 `<infinite-scroller>` 验证：`mountTag: "INFINITE-SCROLLER"`，批注开启状态下滚轮滚动 `scrollTopAfter: 350`，批注层同步位移 `overlayTopAfter: -350`（1:1 原生跟随）。
