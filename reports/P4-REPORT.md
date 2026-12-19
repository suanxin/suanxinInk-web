# Suanxin Ink Web — P4 阶段交付报告（V1 MVP Web SDK）

## 一、交付概览

P4 阶段基于 P3 Windows + Chrome 159 + GAOMON M6 实机验收结论，完成了框架无关的 **Suanxin Ink Web V1 MVP SDK**（`src/sdk/`）及模拟 `suanxin.xyz` 5 行接入演示页（`sdk-demo.html`）。

### 新增文件清单

- `src/sdk/input-guard.js`：针对 GAOMON M6 + Windows Ink 实机坑点加固的指针会话控制器（`activePointerId` 锁定、笔 `pressure=0` 继承防粗细尖峰、`pointercancel` 自动提交）
- `src/sdk/storage.js`：按规范化 URL 归档的 IndexedDB 双表存储（`url_pages` + `media_blobs`）、多页白板、白板锁定与网页/白板双独立 Undo/Redo 栈
- `src/sdk/whiteboard.js`：独立无限画布白板（平移缩放、P2.2 同源有界世界概览层防交互闪白、画笔/均匀荧光笔/整笔橡皮擦/渐隐激光笔、系统截图粘贴与移动/角点等比缩放）
- `src/sdk/toolbar.js`：Shadow DOM 样式隔离的共享悬浮教学工具栏（支持收起防遮挡 OBS 画面）
- `src/sdk/index.js`：单入口 `mountSuanxinInk(options)`，提供 Flex 左右分屏、拖拽调宽、左右互换、锁定阅读宽度（策略 A）、SPA 路由监听、快捷键与 `Ctrl+V` 贴图
- `sdk-demo.html`：模拟 `suanxin.xyz` SPA 5 行接入演示页（运行 `npm start` 访问 `http://127.0.0.1:4173/sdk-demo.html`）
- `tests/p4-sdk.test.js`：P4 SDK 核心单元测试
- `experiments/p4/verify-p4.mjs` & `experiments/results/p4/p4-e2e-results.json`：Chromium 端到端验证脚本与结果

---

## 二、`suanxin.xyz` 最小接入方式（5 行代码）

```js
import { mountSuanxinInk } from "./src/sdk/index.js";

window.__SUANXIN_INK__ = mountSuanxinInk({
  contentRoot: document.getElementById("suanxin-host-root"),
  defaultMode: "split",
  lockedReadingWidth: 800
});
```

---

## 三、自动化验收结果

1. **全量单元测试（`npm test`）**：**29/29 全部通过**（22 项 P1/P2/P2.1/P2.2 + 4 项 P3 + 3 项新增 P4 SDK 核心测试）。
2. **Chromium 端到端验证（`experiments/results/p4/p4-e2e-results.json`）**：
   - `consoleErrors = []`，Shadow DOM 悬浮工具栏挂载正常（`toolbarShadowPresent = true`）；
   - 网页批注 + 白板书写 + PNG 截图 Blob 粘贴（`160×90` 存入 `media_blobs`）+ 新增第 2 页白板 + 全模式切换（`split / whiteboard / web`）+ 左右互换全部通过；
   - 开启白板锁定并 SPA 切至 `?problem=1002`：左侧网页批注切为 `0`，右侧完整保留 2 页白板；
   - 解锁切回 `?problem=1001` 并执行 F5 整页刷新：网页批注 `1` 条、白板 `2` 页、第 1 页笔迹 `1` 条与粘贴截图 `1` 张全部从 IndexedDB 完整恢复。

---

## 四、课堂快捷键速查（Windows 本地实机试用）

| 快捷键 | 功能 |
| :--- | :--- |
| `P` / `H` / `E` / `L` / `V` | 切换 画笔 / 荧光笔 / 整笔橡皮擦 / 激光笔 / 浏览穿透（兼白板选图） |
| `Space + 拖拽` 或 `中键拖拽` | 平移无限白板 |
| `Ctrl + 滚轮`（白板区） | 以指针为中心缩放无限白板 |
| `Ctrl + V` | 将系统截图直接粘贴到白板（自动切至选图态以便拖拽移动与角点缩放） |
| `Delete` / `Backspace` | 删除白板上当前选中的截图 |
| `Ctrl + Z` / `Ctrl + Y` | 撤销 / 重做（按最后操作的画布独立执行，互不干扰） |
