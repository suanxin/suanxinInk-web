# Suanxin Ink Web — P6 阶段交付报告（Chrome Manifest V3 浏览器扩展）

## 一、交付概览

P6 阶段基于 V1 SDK 同一套核心引擎，完成了零构建依赖的 **Chrome Manifest V3 浏览器扩展（`extension/`）**，支持在洛谷、Codeforces、AtCoder、技术文档等任意第三方教学网页上开启原生滚动透明批注，并在 Chrome 原生 **Side Panel** 中使用独立无限白板。

### 核心复用与目录结构

- `scripts/build-extension.mjs`（`npm run build:ext`）：零依赖脚本，将 `src/` 下 11 个共享核心模块（P1 笔迹平滑几何、分段透明批注层、GAOMON M6 输入守卫、双层零卡顿无限白板、URL 路由与 IndexedDB 存储、PNG/JSON 备份）同步至 `extension/shared/`，核心引擎复用率 `> 95%`。
- `extension/manifest.json`：标准 MV3 配置（`sidePanel`、`tabs`、`activeTab`、`storage`、`scripting`）。
- `extension/background.js`：Service Worker，负责点击扩展图标自动拉起 Side Panel、监听跨标签页 / SPA URL 变化、同步工具状态，以及调用 `chrome.tabs.captureVisibleTab` 实现框选截屏。
- `extension/content-loader.js` + `extension/content-main.js`：第三方网页批注引擎（默认按需挂载不干扰日常浏览，支持 GAOMON M6 右键侧键单手滚网页、独立网页撤销栈、以及**框选截屏遮罩**）。
- `extension/sidepanel.html` + `extension/sidepanel.js`：Chrome 原生侧边栏无限白板（按当前标签页 URL 自动切换、支持**跨 Tab 锁板**、自动接收框选截屏裁剪贴图、支持 `Ctrl+V` 贴图、导出 PNG 与 JSON 备份恢复）。

---

## 二、Windows Chrome 本地加载与实测步骤（3 步免构建）

1. 在本地仓库拉取最新代码：`git pull`
2. 在 Chrome 地址栏打开 `chrome://extensions/`，打开右上角 **开发者模式**。
3. 点击左上角 **加载已解压的扩展程序**，选择仓库内的 **`extension/`** 文件夹即可完成安装。

### 推荐实测流程（洛谷 / Codeforces / 任意网页）
1. 打开任意题目网页（如洛谷或 Codeforces），点击浏览器右上角 **Suanxin Ink Web** 图标，右侧自动展开独立无限白板。
2. 点击白板顶部 **网页批注: 关 → 开**，即可直接用数位笔在左侧第三方网页题面上平滑圈画，按住右键侧键拖拽可单手滚动网页。
3. 点击 **框选截屏**，在左侧题面或样例图上拖拽框选，松手后自动裁剪并贴入右侧白板（支持拖拽移动与角点等比缩放）。
4. 点击 **锁板** 后切换到其他标签页（如题解或参考文档），右侧白板保持当前推导内容不切换。

---

## 三、自动化验收结果

1. **全量单元测试（`npm test`）**：**37/37 全部通过**（含 P6 新增 3 项：MV3 清单校验、`extension/shared/` 与 `src/` 一致性校验、`captureVisibleTab` 高分屏裁剪坐标换算与越界钳制）。
2. **Chromium 端到端验证（`experiments/p6/verify-p6.mjs`）**：
   - `consoleErrors = []`（零报错）；
   - Side Panel 白板流畅绘制 + 模拟 `captureVisibleTab` 裁剪贴图成功 + 开启锁板跨站切换 URL（`codeforces.com`）后笔迹与贴图 100% 保留；
   - 模拟第三方 OJ 页面注入 `content-main.js`：分段透明批注落笔、滚动重绘次数 `0`、独立网页撤销/重做全通过。
