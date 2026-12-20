# Suanxin Ink Web（算心墨迹 Web）

<p align="center">
  <strong>零依赖、低延迟、框架无关的 Web 教学批注与算法白板 SDK</strong><br>
  10 行代码，为任意题库、文档站或在线课程加上「网页跨分带 1:1 批注 + 锁板无限白板 + 算法教学图元」
</p>

<p align="center">
  <a href="./README.en.md"><strong>English README</strong></a> ·
  <a href="./docs/SDK-INTEGRATION-GUIDE.md"><strong>AI 接入文档</strong></a> ·
  <a href="https://suanxinink-web.pages.dev/"><strong>在线试玩官网</strong></a> ·
  <a href="https://suanxinink-web.pages.dev/board.html"><strong>在线纯白板</strong></a> ·
  <a href="./docs/RELEASE-NOTES-v0.1.0.md"><strong>v0.1.0 发布说明</strong></a>
</p>

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg">
  <img alt="Dependencies" src="https://img.shields.io/badge/dependencies-0-brightgreen.svg">
  <img alt="Module" src="https://img.shields.io/badge/ESM-Pure%20Native-informational.svg">
  <img alt="Tests" src="https://img.shields.io/badge/tests-54%2F54%20passing-success.svg">
</p>

---

## 为什么做算心墨迹 Web？

市面上优秀的通用白板（如 Excalidraw、tldraw）擅长独立画图，但在**讲算法题、读文档、做网课直播**时缺少关键闭环：无法在长网页上 1:1 紧贴文字批注，也缺少数组、矩阵、图论节点吸附连线等理科教学图元。

**Suanxin Ink Web** 使用一套 **18 模块纯 ESM 内核**，同时提供三种开箱即用的形态，并针对 **Windows + Chrome + 数位板（Windows Ink）+ OBS 直播** 进行了实机压测与防冲突优化：

| 形态 | 入口 | 适用场景 |
| :--- | :--- | :--- |
| **Web SDK** | `import { mountSuanxinInk } from "suanxin-ink-web"` | 嵌入自有教学/题库/文档站（如 `suanxin.xyz`），10 行代码按需开启分屏批注与白板 |
| **独立纯白板** | `board.html`（支持 `?deck=<课件名>`） | 无干扰全屏无限白板，适合纯板书授课与 OBS 单窗口推流 |
| **Chrome 插件（MV3）** | `extension/` | 在任意第三方网站（洛谷、Codeforces、AtCoder、文档站等）左侧网页批注 + 右侧 Side Panel 无限白板 |

---

## 核心特性

- **网页跨分带 1:1 透明批注**：按 `1024px` 纵向分段按需创建透明 Canvas，直接挂载于真实滚动容器（兼容 `document` 与 SPA 内嵌滚动区），支持锁定阅读宽度防文字重排、跨分带几何框选，滚轮滚动零漂移。
- **算法与理科教学专属图元（G01–G12）**：
  - 拖拽创建**带下标数组（`S`）**与**可编辑矩阵（`G`）**，双击单元格键盘原位录数（含中文 IME 护栏）；
  - **自动编号图论节点（`N`）**、步骤徽章与**边缘精确吸附箭头（`A`）**，拖动节点或克隆子图时连接线自动跟随并保持拓扑；
  - 手绘停顿 **300ms 智能图形规整**（直线/矩形/菱形/椭圆）、临时激光笔自动消退、**G12 互动网页卡片**；
  - 5 套纸张模板（点阵/方格/横线/纯白/护眼黑板）+ Shadow DOM 悬浮课堂倒计时。
- **零业务耦合持久化 + 锁板跨题推导**：自动拦截 SPA 路由按规范化 URL 隔离 IndexedDB 存储；开启「锁板」后切换左侧题目，右侧白板保持锁定不切换；也可注入 7 方法 `options.storage` 适配器对接自有云端数据库与对象存储。
- **数位板与 OBS 直播级手感**：前景实时层 + 历史缓存层双层渲染，`pointerrawupdate` / `getCoalescedEvents` 高频采集，内置 Windows Ink 指针守卫（GAOMON M6 实测，防侧键冲突与零压丢笔）与轻量 OBS 性能 HUD。
- **无损 DOM 包裹 & Shadow DOM 隔离**：挂载时原节点无损移入左侧窗格，`destroy()` 时精确归还原位置；工具栏与控件全在 Shadow DOM 内，不与宿主 Tailwind / AntD / ElementUI 样式冲突。

---

## 快速开始

### 1. 本地预览与 10 秒试玩

```bash
git clone https://github.com/suanxin/suanxinInk-web.git
cd suanxinInk-web
npm start
```

启动后访问：
- **官方交互落地页 & 10 秒试玩（中英双语）**：`http://127.0.0.1:4173/landing.html`
- **Web SDK 分屏 SPA 演示**：`http://127.0.0.1:4173/sdk-demo.html`
- **独立纯白板 Web App**：`http://127.0.0.1:4173/board.html`
- **P1 / P2 / P3 性能与硬件实验台**：`/index.html`、`/p2.html`、`/p3.html`

> Windows 下也可直接双击根目录的 `start.cmd`。

### 2. 在你的网站中接入 Web SDK（10 行代码）

**推荐零拷贝安装（上游修复 Bug 后一条命令即可同步）：**

```bash
# 跟踪开发分支（或替换为具体 Tag，如 #v0.1.0）
npm install github:suanxin/suanxinInk-web#dev/sdk-v1

# 后续同步上游更新
npm update suanxin-ink-web
```

```js
import { mountSuanxinInk } from "suanxin-ink-web";

const ink = mountSuanxinInk({
  contentRoot: document.getElementById("app-content"),
  initialMode: "split",      // "web" | "split" | "whiteboard"
  initialTool: "pen",
  lockedReadingWidth: 840
});
await ink.readyPromise;
```

> **AI-Native 极速对接**：把 [**`docs/SDK-INTEGRATION-GUIDE.md`**](docs/SDK-INTEGRATION-GUIDE.md) 直接交给 Cursor / Claude Code / Gemini，AI 即可按规范自动完成 React / Vue / Next.js / 原生 HTML 接入与云端存储适配。

---

## 常用快捷键（SDK 与 Chrome 插件通用）

| 快捷键 | 功能 |
| :--- | :--- |
| `P` / `H` / `E` / `K` / `V` | 画笔（按住 `Ctrl` 为临时笔，停顿 300ms 自动规整图形） / 荧光笔 / 整笔橡皮 / 激光笔 / 选择（任意工具下 `Alt + 左键` 临时选中不切工具） |
| `L` / `A` / `R` / `D` / `O` / `T` | 直线 / 箭头 / 矩形 / 菱形 / 椭圆 / 原位文字 |
| `S` / `G` / `N` / `F` | 拖拽数组 / 拖拽矩阵 / 图论节点 / 切换 45° 排线填充 |
| `1`–`5` / `[` `]` | 切换颜色（红/蓝/黑/绿/橙，选中图元实时改色） / 笔宽变细或变粗 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做（网页层与白板层独立栈） |
| `Ctrl+D` / `Ctrl+L` | 克隆选中项（保留连线拓扑） / 锁定或解锁选中项 |
| `Ctrl+V` / `Delete` | 粘贴剪贴板截图到白板 / 删除未锁定选中项 |
| `Space` + 拖拽 / 右键拖拽 | 平移白板 / 拖拽滚动网页 |
| `PageUp` / `PageDown` / `Tab` | 上一页 / 下一页白板 / 收起或展开工具栏 |

---

## Chrome 扩展安装与官网部署

### Chrome Manifest V3 扩展

```bash
npm run build:ext      # 同步 18 个共享核心模块到 extension/shared/
npm run build:release  # 校验 Manifest V3 并生成 dist/suanxin-ink-extension-v0.1.0.zip
```

在 Chrome 打开 `chrome://extensions/` → 开启 **开发者模式** → **加载已解压的扩展程序** → 选择 `extension/` 目录即可使用。

### 一键部署官方落地页（推荐 Cloudflare Pages）

在 Cloudflare Pages 关联本仓库，填入以下两项即可上线独立官网（含 10 秒试玩、独立白板与 AI 文档）：

- **Build command**：`npm run build:pages`
- **Build output directory**：`_site`

---

## 测试、样板间与文档

```bash
npm test   # 运行全部 54 项自动化单元测试
```

- **真实生产样板间**：**算心网（`suanxin.xyz`）**
- **接入与同步指南（AI Agent 通用）**：[`docs/SDK-INTEGRATION-GUIDE.md`](docs/SDK-INTEGRATION-GUIDE.md)
- **v0.1.0 发布说明**：[`docs/RELEASE-NOTES-v0.1.0.md`](docs/RELEASE-NOTES-v0.1.0.md)
- **桌面端元素复刻验收报告（G01–G12 / R01–R16）**：[`reports/ELEMENT-REPLICATION-REPORT.md`](reports/ELEMENT-REPLICATION-REPORT.md)
- **阶段工程报告**：[`P2.2`](reports/P2.2-REPORT.md) · [`P3`](reports/P3-REPORT.md) · [`P4`](reports/P4-REPORT.md) · [`P5`](reports/P5-REPORT.md) · [`P6`](reports/P6-REPORT.md) · [`P7`](reports/P7-REPORT.md)

## License

[Apache-2.0](./LICENSE)
