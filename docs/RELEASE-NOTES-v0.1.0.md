# Suanxin Ink Web v0.1.0 Release Notes

> 零依赖、低延迟、框架无关的 Web 教学批注与算法白板系统首个公开版本（Web SDK + 独立纯白板 + Chrome Manifest V3 扩展）。  
> First public release of the zero-dependency Web Annotation & Algorithm Whiteboard SDK, standalone whiteboard, and Chrome MV3 extension.

---

## 核心亮点 / Highlights

- **完整复刻桌面端 G01–G12 教学元素与 R01–R16 交互规范**：
  - 拖拽创建带下标数组（`S`）、可编辑矩阵（`G`）、自动编号图论节点（`N`）、步骤徽章、边缘吸附与实时跟随箭头（`A`）、手绘 300ms 智能规整、临时笔与 G12 互动网页卡片。
  - 统一多选、框选、8 手柄等比缩放、克隆保留连接线拓扑（`Ctrl+D`）、分层置底锁图（`Ctrl+L`）与网页跨分带几何图形。
- **Web SDK 零拷贝接入 + AI 友好文档**：
  - `package.json` 已提供标准 ESM `exports`（`.`、`./sdk`、`./storage`），支持通过 `npm install github:suanxin/suanxinInk-web#v0.1.0` 直接安装。
  - 新增 [`docs/SDK-INTEGRATION-GUIDE.md`](./SDK-INTEGRATION-GUIDE.md)，可直接交给 Cursor / Claude Code / Gemini 完成站点自动对接。
- **官方交互落地页 & 10 秒在线试玩**：
  - 新增中英双语在线试玩官网（[https://suanxinink-web.pages.dev/](https://suanxinink-web.pages.dev/)）与独立纯白板（[board.html](https://suanxinink-web.pages.dev/board.html)），并提供 `npm run build:pages` 构建脚本。
- **数位板与交互打磨**：
  - 修复文字工具（`T`）点击后焦点丢失及未聚焦编辑器导致 `V` 等快捷键无响应的问题。
  - Chrome 扩展侧边栏同步支持 `1`–`5` 换色、`[` / `]` 调笔宽与 `PageUp`/`PageDown` 翻页。

---

## 安装与使用 / Install & Usage

### Web SDK

```bash
npm install github:suanxin/suanxinInk-web#v0.1.0
```

```js
import { mountSuanxinInk } from "suanxin-ink-web";

const ink = mountSuanxinInk({
  contentRoot: document.getElementById("app-content"),
  initialMode: "split",
  initialTool: "pen",
  lockedReadingWidth: 840
});
```

### Chrome 扩展 / Chrome Extension

1. 下载本 Release 附件 `suanxin-ink-extension-v0.1.0.zip` 并解压（或在仓库中运行 `npm run build:release` 生成）。
2. 在 Chrome 打开 `chrome://extensions/`，开启右上角 **开发者模式**，点击 **加载已解压的扩展程序** 并选择解压后的目录。

---

## 质量验证 / Verification

- 自动化单元测试（`npm test`）：**54 / 54 PASS**
- Playwright 端到端回归（`verify-p3` – `verify-p8` + `verify-replication`）：**7 / 7 PASS**（0 console errors, 0 page errors）
- 详见 [`reports/ELEMENT-REPLICATION-REPORT.md`](../reports/ELEMENT-REPLICATION-REPORT.md)
