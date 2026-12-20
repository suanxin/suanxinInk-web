# Suanxin Ink Web（算心墨迹 Web）

零运行时依赖、低延迟、框架无关的 Web 教学绘图与网页批注系统。面向 **Windows + Chrome + 数位板（Windows Ink 开启）+ OBS 直播授课** 深度优化，同时提供三种使用形态：

1. **Web SDK（`src/sdk/index.js`）**：面向自有教学网站（如 `suanxin.xyz`），10 行代码接入左右分屏（网页批注 + 独立无限白板）。
2. **独立纯白板 Web App（`board.html`）**：无干扰全屏无限白板，适合纯板书授课与 OBS 单窗口推流（支持 `?deck=<名称>` 区分多套独立课件）。
3. **Chrome Manifest V3 扩展（`extension/`）**：支持任意第三方网站（洛谷、Codeforces、AtCoder、Gemini 等含自定义滚动容器的 SPA 页面），左侧原生跟随网页批注 + 右侧 Chrome Side Panel 无限白板 + 框选截屏贴入白板。

---

## 快速启动

```bash
npm start
```

启动后可访问：
- **官方交互落地页 & 10 秒试玩（中英双语）**：`http://127.0.0.1:4173/landing.html`
- **Web SDK 左右分屏演示**：`http://127.0.0.1:4173/sdk-demo.html`
- **独立纯白板 Web App**：`http://127.0.0.1:4173/board.html`
- **P1/P2/P3 性能与硬件实验台**：`/index.html`、`/p2.html`、`/p3.html`

Windows 下也可直接双击根目录的 `start.cmd`。

---

## 核心特性

- **双层零延迟数位笔管线**：前景层实时绘制 + 历史层静态缓存（画笔采用平滑二次贝塞尔变宽轮廓填充），`pointerrawupdate` / `getCoalescedEvents` 高频采集，完整兼容 GAOMON M6（Windows Ink 开启）与侧键映射。
- **网页原生滚动分段透明批注层**：按 `1024px` 纵向分段按需创建透明 Canvas，直接挂载于网页真实滚动容器（支持 `document`、SPA 内嵌容器及 `<infinite-scroller>` 等自定义 Web Component），滚轮滚动零重绘、1:1 原生跟随。
- **独立无限白板**：支持多页切换、中键/右键/空格拖拽平移、滚轮缩放、URL 自动绑定与「锁板」跨页推导、`Ctrl+V` 粘贴系统截图（支持移动、等比缩放、**置底锁图 / 解锁底图**）。
- **通用学科与算法教学进阶能力（P7）**：
  - 手绘质感几何图元（直线、箭头、矩形、椭圆，按住 `Shift` 锁定角度/正方/正圆）与文字标注；
  - 一键插入算法图元：**带下标数组（`+数组`）**、**4×5 DP 矩阵（`+矩阵`）**、**自动编号图节点（`+节点`）**；
  - 5 套纸张背景模板：点阵纸、方格纸、横线纸、纯白纸、护眼黑板；
  - Shadow DOM 悬浮课堂倒计时（1/3/5/10 分钟快捷预设）。
- **数据安全与直播辅助**：IndexedDB 持久化、网页/白板独立撤销栈、一键导出高清 PNG、全量 JSON 备份与恢复、可吸边收起的 Shadow DOM 悬浮工具栏、轻量性能 HUD。

---

## Web SDK 接入指南（`suanxin.xyz` 与开源接入）

> 完整对接文档（含 React / Vue / Next.js / 原生 HTML 模板、全部 API 契约、自定义云端存储接口与避坑清单，**可直接交给 AI 编程助手阅读并自动对接**）：[**`docs/SDK-INTEGRATION-GUIDE.md`**](docs/SDK-INTEGRATION-GUIDE.md)

在宿主页面引入 `src/sdk/index.js` 并挂载到内容根节点即可（无需向 SDK 传题目 ID，自动按规范化 URL 绑定持久化）：

```html
<script type="module">
  import { mountSuanxinInk } from "./src/sdk/index.js";

  window.__SUANXIN_INK__ = mountSuanxinInk({
    contentRoot: document.getElementById("app-content"),
    initialMode: "split", // "web" | "split" | "whiteboard"
    initialTool: "pen"
  });
</script>
```

---

## Chrome 扩展安装与打包

1. 同步核心引擎到扩展目录（或直接打包 ZIP）：
   ```bash
   npm run build:ext      # 同步 18 个共享核心模块到 extension/shared/
   npm run build:release  # 校验 Manifest V3 并生成 dist/suanxin-ink-extension-v0.1.0.zip
   ```
2. 在 Chrome 地址栏打开 `chrome://extensions/`，开启右上角 **开发者模式**，点击 **加载已解压的扩展程序**，选择本项目中的 `extension/` 目录即可使用。

---

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `P` / `H` / `E` / `L` / `V` | 画笔 / 荧光笔 / 整笔橡皮 / 激光笔 / 浏览选图 |
| `Shift` + 拖拽图形 | 锁定 45° 直线箭头 / 正方形 / 正圆 |
| `Space` + 拖拽 或 鼠标右键拖拽 | 平移白板 / 滚动网页 |
| `Ctrl+V` | 将剪贴板截图贴入白板 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做（网页批注与白板独立栈） |
| `Delete` / `Backspace` | 删除当前选中的图片或图形 |

---

## 测试与阶段验收报告

```bash
npm test
```

各阶段详细实验与验收记录见 `reports/`：
- [P2 / P2.1 / P2.2 瓦片金字塔性能研究](reports/P2.2-REPORT.md)
- [P3 实机硬件与分段网页批注验证](reports/P3-REPORT.md)
- [P4 Web SDK MVP 与双层流畅笔迹](reports/P4-REPORT.md)
- [P5 OBS 直播打磨、备份与性能 HUD](reports/P5-REPORT.md)
- [P6 Chrome Manifest V3 扩展](reports/P6-REPORT.md)
- [P7 几何、算法图元、画纸模板与倒计时](reports/P7-REPORT.md)
- [桌面端元素全量复刻验收报告（G01–G12 / R01–R16）](reports/ELEMENT-REPLICATION-REPORT.md)
- [Web SDK 完整接入文档（AI Agent / 开发者通用）](docs/SDK-INTEGRATION-GUIDE.md)
- [总体产品规划文档](docs/PRODUCT-PLAN.md)
