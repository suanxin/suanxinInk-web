# Suanxin Ink Web — P5 阶段交付报告（OBS 课堂打磨、侧键交互与数据备份导出）

## 一、交付概览

P5 阶段面向真实 OBS 直播授课与 `suanxin.xyz` V1 投产，完成了课堂交互顺手度打磨、高清 PNG 与全量 JSON 备份恢复、以及轻量 OBS 实时性能监控浮窗。

### 新增与升级模块

- `src/sdk/backup.js`（新增）：
  - **当前白板高清 PNG 导出（`exportWhiteboardPageToPngBlob`）**：按当前白板页所有笔迹和贴图自动计算内容包围盒（含纸底与点阵），以最高 `2x`（单边上限 `4096px`）离屏渲染导出为 `.png`；
  - **全量 JSON 备份与恢复（`exportStorageToBackupJson` / `importBackupJsonToStorage`）**：将所有 URL 页面的网页批注、多页白板与 `media_blobs` 二进制贴图（Base64 内联）打包为 `suanxin-ink-backup-v1` JSON 文件，支持清空缓存后一键无损恢复。
- `src/sdk/perf-hud.js`（新增）：
  - **OBS 性能监控浮窗（`ObsPerfHud`）**：默认隐藏且零 `rAF` 后台开销；按 `Ctrl+Shift+P` 或点击工具栏「监控」开启，实时展示 FPS、网页批注活跃条带/显存估算、白板笔数/历史层重绘次数与 Chrome JS Heap。
- `src/sdk/toolbar.js`（升级）：
  - 增加左侧拖拽手柄（`⠿`），支持自由拖动并在松手时**自动吸边**到最近视口边缘；
  - 增加「存PNG」「备份」「恢复」「监控」入口及非阻塞式 Toast 提示条；支持 `Tab` 键一键收起/展开防遮挡 OBS 画面。
- `src/sdk/whiteboard.js` & `src/sdk/index.js`（升级）：
  - **GAOMON M6 右键侧键单手漫游**：在白板区按住右键侧键拖拽可直接平移无限白板（无需左手按 `Space`）；在网页批注区按住右键侧键拖拽可直接上下/左右滚动网页；
  - 全面加固 `setPointerCapture` 异常容错，防止高频笔事件切换瞬间抛出 `NotFoundError` 中断书写；
  - 补全课堂快捷键：`1–5` 切颜色、`[` / `]` 调粗细、`PageUp` / `PageDown` 白板翻页、`Tab` 收起/展开工具栏、`Ctrl+Shift+P` 开关性能监控。

---

## 二、自动化验收结果

1. **全量单元测试（`npm test`）**：**34/34 全部通过**（含新增 4 项 P5 单元测试：JSON 备份含二进制 Blob 往返一致、非法 schema 拦截、白板内容包围盒计算、工具栏吸边算法）。
2. **Chromium 端到端回归（`verify-p3.mjs` / `verify-p4.mjs` / `verify-p5.mjs`）**：
   - `consoleErrors = []`（零报错）；
   - 右键侧键拖拽白板平移 `+90px / +50px`、拖拽网页滚动 `+100px` 均精确生效；
   - 导出 PNG 生成有效 `image/png`（`20,994` 字节）；
   - 导出 JSON 备份 → 清空 IndexedDB → 导入恢复：网页批注、白板笔迹与粘贴截图 100% 完整还原；
   - OBS 性能监控 HUD 开关正常，60 笔连续书写压测仅耗时 `57.4 ms`，`scrollRedrawCount = 0`。

---

## 三、最新课堂快捷键一览

| 快捷键 / 手势 | 功能 |
| :--- | :--- |
| `P` / `H` / `E` / `L` / `V` | 画笔 / 荧光笔 / 整笔橡皮擦 / 激光笔 / 浏览穿透（白板选图） |
| `1` – `5` | 快速切换当前工具预设颜色 |
| `[` / `]` | 减小 / 增大画笔粗细（细 `2.5` / 中 `4` / 粗 `6.5`） |
| **右键侧键拖拽**（白板区） | 单手平移无限白板（兼容 `Space + 左键` / 中键拖拽） |
| **右键侧键拖拽**（网页区） | 单手滚动网页（无需切换浏览模式） |
| `PageUp` / `PageDown` | 上一页 / 下一页白板 |
| `Tab` | 一键收起 / 展开悬浮工具栏 |
| `Ctrl + Shift + P` | 开关 OBS 实时性能监控浮窗 |
| `Ctrl + Z` / `Ctrl + Y` | 独立撤销 / 重做（网页与白板互不干扰） |
| `Ctrl + V` / `Delete` | 粘贴系统截图到白板 / 删除选中截图 |
