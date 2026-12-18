# 算心墨迹 Web · P1 参考线与 P2 性能实验

当前包含 **P1 最小参考线**（`index.html`）和 **P2 自动化性能实验台**（`p2.html`）：用最小实现验证数位笔输入、因果增量几何和 Canvas 2D 参考渲染，并比较全量重绘、整屏位图复用和世界坐标瓦片缓存。

## 运行

零运行时依赖，要求 Node.js 24+。

```powershell
node scripts/serve.mjs
# 打开 http://127.0.0.1:4173
```

Windows 下也可以直接双击项目根目录的 `start.cmd`，它会保持一个本地服务窗口。也可以使用 `npm start`。运行测试：

```powershell
npm test
```

## P2 自动化实验

P2 实验台页面是 `p2.html`，测量代码、场景与三种策略在 `src/p2/`，自动化脚本在 `experiments/`。完整分析见 [P2 实验报告](reports/P2-REPORT.md)。

```powershell
npm run p2:smoke    # 5 组冒烟，约 1 分钟
npm run p2:full     # 完整 A/B/C 矩阵，78 次运行
npm run p2:heavy    # 10 万条 broad 平移压力
npm run p2:load     # 同步 vs 分块加载与首次绘制
npm run p2:analyze  # 原始 JSON -> summary JSON/CSV
```

脚本使用本机 Chrome 与已安装的 Playwright（本地或全局均可，不会把它加入运行时依赖）。可用 `PLAYWRIGHT_MODULE` 指定 Playwright 入口，用 `CHROME_PATH` 指定 Chrome。脚本会自动启动临时静态服务，不会占用 4173 端口。

**三种策略：** A 每帧全量重绘可见历史；B 整屏位图，平移复用并补画新暴露区域，缩放期间用缓存预览；C 当前缩放的 512px 世界坐标瓦片缓存，带 128MB 估算上限和 LRU 淘汰。三者共用同一场景、空间索引、几何、输入和视口轨迹；渲染前视口平移对齐到整设备像素，避免无意义的亚像素重采样。

**P2 测量口径：** `src/p2/stats.js` 记录每个 rAF 间隔，不再丢弃超过 1000ms 的间隔，并分为 `normal`、`long`、`visible-stall`、`background`。导出保留全部帧、前 30 个异常、连续长帧统计、LoAF/长任务条目（只取运行窗口内）和恢复后的两帧观察值。历史生成、索引、输入处理、几何、绘制、遥测与恢复分别计时；JS 绘制调用耗时和帧间隔分开报告。

## P1 已实现

- `pointerrawupdate` + `getCoalescedEvents()`，不支持时降级到 `pointermove` + 合并事件。
- 数位笔和鼠标输入；记录每个原始采样的时间、坐标、压感；鼠标几何压感固定为 1。
- 因果 streamline 平滑与增量轮廓状态，跨批量结果与离线算法一致。
- Canvas 2D 参考渲染：整屏静态底图缓存 + 活跃笔迹叠加；新笔迹只追加到静态底图。
- 合成历史笔迹（0 / 250 / 1000 / 5000 条，固定种子），用于不同历史量下的压力测试。
- 按原始采样间隔回放全部真实笔迹；回放会重置性能统计，界面标签会显示“回放测量”。
- 输入、几何、合成、绘制、帧间隔的统计与活跃帧间隔直方图。
- 导出可复现实验 JSON：原始采样、合成历史设置、浏览器/画布信息和统计结果。
- P1 测试：几何跨批量一致性、统计模块与合成历史的确定性；P2 核心测试另见 `tests/p2-core.test.js`。

## P1 没有实现

- 浏览器扩展、任意网页批注、左右分屏、URL 文档。
- 荧光笔、橡皮、触摸、选择、撤销重做、无限画布平移缩放。
- P1 界面仍没有世界坐标瓦片缓存和空间索引；P1 静态层仍是整屏位图，窗口尺寸变化会重画。P2 实验台另行实现了世界坐标瓦片和空间网格，尚未接回 P1 界面。
- WebGL 2、WebGPU、Worker、OffscreenCanvas、Rust/Wasm 加速。
- 真实笔尖到屏幕的端到端延迟测量。

## 测量口径

| 指标 | 含义 |
|---|---|
| 输入排队 | 处理函数开始时的 `performance.now()` 减去事件的 `timeStamp`。包含浏览器内部派发和线程排队。 |
| 输入处理 | 从进入输入处理器到返回的时间，包含采样追加、几何状态更新，抬笔时也包含提交。 |
| 几何构建 | 活跃帧里调用增量轮廓构建的时间。 |
| 静态底图合成 | 将静态位图绘制到显示画布的时间。 |
| 活跃笔迹绘制 | 组装路径并填充当前笔迹的时间。 |
| 帧间隔 | 相邻 `requestAnimationFrame` 回调时间戳的差。 |
| 刷新估计 | 空闲帧间隔 p50 换算的近似刷新率；不是浏览器提供的真实显示器刷新率。 |
| 长帧 | 活跃帧间隔超过刷新估计的 1.5 倍。界面上统计最近 2048 个值，导出使用完整滚动缓冲区。 |

所有数字都是**浏览器内耗时**。`requestAnimationFrame` 的时间戳不是屏幕扫描出光时间；真正的笔尖到屏幕延迟必须用外部高速相机或光电测量。

**测量上下文：** 实时书写时会记录输入排队和输入处理；回放不经过指针事件处理器，所以纯回放导出的 `inputQueue` / `inputProcessing` 为 0，导出中的 `measurement.timingContext` 会标明 `replay`。回放结束后重新书写会标记为 `mixed`；点“重置统计”后重新书写才是干净的 `live` 测量。

“重置统计”只清空计时缓冲区，不删除录制日志。导出中的 `measurement.recordedStrokeIndexAtMetricsReset`、`recordedStrokesSinceMetricsReset` 和 `recordedSamplesSinceMetricsReset` 标明本次计时覆盖的是录制日志末尾的哪一段；界面“统计覆盖”也会显示同样的范围。

浏览器内统计缓冲区最多保留 20000 个值，界面使用最近 2048 个值；导出同时包含完整滚动缓冲区和汇总。

## 导出结构

导出的 JSON 以 `suanxin-ink-p1-run@1` 为 schema：

- `app` / `browser` / `viewport` / `canvas` / `input` / `measurement` / `memory`
- `measurement.timingContext`：`live`、`replay` 或 `mixed`；`measurement.inputHandlerCalls` 记录输入处理器调用次数
- `measurement.recordedStrokeIndexAtMetricsReset` / `recordedStrokesSinceMetricsReset` / `recordedSamplesSinceMetricsReset`：计时覆盖的录制日志范围
- `syntheticHistory`：合成历史数量、种子和画布尺寸
- `recordedStrokes`：真实笔迹的原始采样（`t` 相对该笔起笔，单位为毫秒）
- `metrics.summary`：所有计时指标的 p50 / p95 / p99 / 最大 / 平均
- `metrics.series`：截断到 20000 点的滚动样本序列
- `metrics.frameHistogram`、`metrics.derived`：直方图和派生值

做比较时至少保持：同一台机器、同一浏览器版本、同一 DPR、同一刷新率、同一合成历史数量和种子、同一笔宽/输入方式。需要记录 OBS 是否开启；当前页面本身不控制 OBS。

## 已知边界

- 活跃笔迹的轮廓状态更新是增量的，但每帧仍会复制整条轮廓并组装 Canvas 路径，因此长笔画绘制仍是 O(n)/帧；P2/P3 再对比尾块增量绘制。
- 活跃帧只统计正在绘制的 `requestAnimationFrame` 帧；回放中两条笔迹之间的等待不再算入活跃帧。
- 静态层是整屏位图，不是世界坐标瓦片；平移/缩放/改变尺寸会重画整层。
- 输入更新只支持笔和鼠标；触摸被忽略。`pointerrawupdate` 在 Safari 不可用，会自动降级到 `pointermove`。
- 鼠标的原始压感不会被当作真实压感使用；几何使用固定满压。
- 合成历史只用于压力测试，不进入真实笔迹录制日志。
- 本阶段不测软件渲染/硬件加速开关差异；Canvas 2D 可以用 `getContextAttributes()` 查看浏览器实际返回的 `desynchronized` 属性，导出中有记录。

## 许可证

Apache-2.0。详见 [LICENSE](./LICENSE)。
