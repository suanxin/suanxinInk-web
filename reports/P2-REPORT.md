# 算心墨迹 Web · P2 自动化性能研究

日期：2026-12-18。研究对象：`Y:\sites\suanxinInk-web`。原桌面项目只读参考，未修改。

## 结论摘要

- **A（每帧全量重绘）只适合作为正确性基准**：可见历史 1000 条时 p95 已约 75ms，5000 条约 451ms，50000 条约 2344ms；不再适合作为生产方案。
- **B（整屏位图复用）是 MVP 默认候选**：静止书写 0–5000 条、60Hz 下 p95 16.8ms；内存固定（DPR1 约 8.7MB）。代价是 2 万条以上宽场景平移会频繁超帧，缩放恢复后可能出现 150–300ms 的单帧卡顿。
- **C（512px 世界坐标瓦片）是宽场景大历史平移的最佳候选**：20000 条 broad 水平平移 p95 16.8ms，50000 条 p95 16.9ms，100000 条 p95 16.8ms；但每次新瓦片同步栅格化会造成 100–334ms 的长帧，20k 密集缩放恢复后甚至出现约 768ms 的延迟帧。
- **组合平移+缩放仍是未解瓶颈**：20000 条 broad 下 A/B/C 的 p95 分别约 169.5/183.6/182.1ms，都有 27–29 个长帧。低分辨率整屏预览和 256px 小瓦片两项尝试都更差，已恢复 512px 瓦片并默认关闭低清预览。
- **历史加载**：分块生成把 50000 条 dense 的单次主线程阻塞从约 397ms 降到约 16ms，但首次完整绘制仍需约 1.1–3.6s；下一步应做渐进式首次绘制/瓦片调度，而不是继续只优化生成函数。
- **暂不建议直接转向 WebGL 2 / WebGPU / Rust-Wasm**：当前瓶颈是视口变化后的重建/恢复调度与首次绘制，而不是静态书写吞吐。只有产品必须保证 20000+ 条 broad 的组合平移缩放、或 50000 条 dense 的秒开体验，才值得进入 GPU 或 Worker 方向的对照实验。

## 运行方式

```powershell
npm test              # 17 个单元测试，包含 P2 测量、场景、视口、分块生成
npm run p2:smoke      # 5 组冒烟，约 1 分钟
npm run p2:full       # 78 次完整运行，约 8–12 分钟
npm run p2:heavy      # 100000 条 broad 平移压力
npm run p2:load       # 同步 vs 分块加载 + 首次完整绘制
npm run p2:analyze    # 读取 p2-raw-full.json 生成 summary JSON/CSV
```

脚本自动启动临时静态服务，不占用 4173。需要本机 Chrome 与已安装的 Playwright（本地或全局）；可用 `PLAYWRIGHT_MODULE` / `CHROME_PATH` 指定。没有把 Playwright 加入运行时依赖。实验页面：<http://127.0.0.1:4173/p2.html>（先 `npm start`）。

## 测量体系修正

| 原 P1 问题 | P2 处理 |
|---|---|
| 只统计正在绘制的活跃帧，漏掉抬笔前后、短笔迹间隔和视口交互时的帧 | `FrameRecorder` 在场景窗口内记录每一个 rAF 间隔；不再按“是否有 active 笔迹”分类 |
| 超过 1000ms 的帧间隔被丢弃 | 不丢弃；可见时标为 `visible-stall`，隐藏标签页/后台暂停标为 `background`，二者分开汇总 |
| 重置统计会让早期加载/重建成本丢失 | P2 测量不重置；场景准备、首次绘制、运行帧、恢复事件分别保存 |
| JS 绘制调用耗时被当作渲染耗时 | `drawMs` 只测 JS 调用；帧间隔另计；还接入 LoAF 和 Long Task 条目 |
| 滚动缓冲区覆盖可能丢失异常 | P2 保留完整帧数组，同时额外保存前 30 个异常；没有固定容量丢弃 |
| 统计面板本身可能干扰 | P2 页面没有每帧 DOM 面板；遥测写入单独计时，p95 约 0.1ms |

P2 在正式计时前做 3 次预热绘制，并等待连续 3 个正常 rAF 间隔作为稳定窗口；运行结束后如果还有恢复动作，再额外观察两帧，记录 `postRestoreFrames`。

全量 78 次运行中记录到 7 个 `visible-stall`（最大 2371.9ms，来自 A 的 50000 条 dense 全量重绘），后台暂停 0 次；LoAF 724 条、Long Task 20 条。可见停顿没有被静默丢弃。

## 三种方案与共享条件

| 方案 | 实现 | 关键细节 |
|---|---|---|
| A 全量重绘 | `src/p2/strategies/full-redraw.js` | 每帧清空并重画所有可见历史；仍用同一个空间索引过滤视口外笔迹，未隐藏任何可见笔迹 |
| B 整屏位图 | `src/p2/strategies/screen-bitmap.js` | 视口大小缓存 + 草稿画布；平移时复制旧图并补画新暴露条带；缩放时使用旧图预览，结束后重建高清缓存 |
| C 世界坐标瓦片 | `src/p2/strategies/tile-cache.js` | 当前缩放级别下 512 CSS px 屏幕瓦片，1px 溢出边，128MB 估算上限与 LRU；平移复用、缩放用上一级预览、手势结束重绘可见瓦片 |

共享条件：同一场景生成器（固定 seed 20261218）、同一空间网格、同一输入脚本、同一 `LiveFreehandStroke` 几何、同一视口轨迹、同一 DPR/画布尺寸。所有视口平移统一对齐到整设备像素，避免无意义的亚像素重采样。三种方案都只对可见笔迹做必要绘制，最终画质一致（见质量检查）。

## 实验环境

- Chrome 159.0.8154.108，Node v24.16.0，Windows 10.0.26200，Playwright（全局安装）
- CPU：11th Gen Intel Core i5-11260H @ 2.60GHz，12 个逻辑线程，系统内存约 24GB
- GPU：Intel Iris Xe Graphics，驱动 32.0.101.7092；WebGL 报告 `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics ... Direct3D11 vs_5_0 ps_5_0, D3D11)`
- Chrome CDP `SystemInfo.getInfo`：`2d_canvas=enabled`、`gpu_compositing=enabled`、`rasterization=enabled_force`、`webgl=enabled`、`webgpu=enabled`；原始结果见 [p2-gpu-status.json](../experiments/results/p2-gpu-status.json)
- Headless Chrome；Playwright viewport 1920×945；画布 1478×773.75 CSS，DPR1 后端 1478×774；另有 DPR2 组（2956×1548）
- 刷新率估计：44 个空闲 rAF 间隔中位 16.70ms，约 59.88Hz。**这是 rAF 估计，不是显示器真实刷新率**；未做 120Hz 真屏测试
- Canvas 上下文属性：`alpha:false`、`desynchronized:true`、`willReadFrequently:false`

该环境有真实 Intel GPU 设备与已启用的 2D Canvas 特性；无头模式仍不等于有头显示路径，且不能替代真实数位笔输入延迟测试。

## 实验矩阵

全量矩阵共 78 次运行：0/1000/5000/20000/50000 条 dense 书写，5000/20000/50000 条 broad 平移，20000 条 broad 垂直/斜向/跳转/组合，5000/20000 条 dense 缩放，5000 条短笔/长笔/局部密集/视口后立即书写，16 秒长跑，以及 DPR2 5000 条。核心组做 2 轮重复并轮换策略顺序。另跑 100000 条 broad 平移。

输入使用 124 条真实数位笔导出中前 12 条（书写）、前 6 条（视口后书写）的固定原始采样，经同一增量几何回放；短笔和超长单笔为固定 seed 的合成输入。**这是输入回放，不代表真实硬件输入延迟。**

## 核心结果

下表是每场景重复轮的中位数；`p95` 为帧间隔，`长帧` 为非后台帧中间隔超过 1.5×刷新估计的数量。完整数据见 [p2-summary-full.csv](../experiments/results/p2-summary-full.csv) 与 [p2-raw-full.json](../experiments/results/p2-raw-full.json)。

| 场景 | A p95 / 长帧 | B p95 / 长帧 | C p95 / 长帧 |
|---|---|---|---|
| write-dense-0 | 16.8ms / 0 | 16.9ms / 0 | 16.8ms / 0 |
| write-dense-1000 | 75.3ms / 73.5 | 16.8ms / 0 | 16.8ms / 0 |
| write-dense-5000 | 451.1ms / 15.5 | 16.8ms / 0 | 16.8ms / 0 |
| write-dense-20000 | 1272.3ms / 8 | 16.8ms / 1 | 16.9ms / 0 |
| write-dense-50000 | 2344.3ms / 4 | 16.8ms / 2 | 16.8ms / 0 |
| pan-broad-5000 | 50.2ms / 67 | 16.8ms / 0 | 16.8ms / 0 |
| pan-broad-20000 | 217.2ms / 20 | 16.8ms / 0 | 16.8ms / 4 |
| pan-broad-50000 | 614.7ms / 9 | 66.9ms / 46 | 16.9ms / 6 |
| pan-vertical-broad-20000 | 233.8ms / 19 | 33.4ms / 30 | 16.8ms / 2 |
| pan-diagonal-broad-20000 | 240.6ms / 18 | 66.8ms / 59 | 16.8ms / 7 |
| zoom-dense-5000 | 409.2ms / 13.5 | 16.8ms / 0 | 16.8ms / 0 |
| zoom-dense-20000 | 1009.7ms / 7 | 16.8ms / 1 | 16.8ms / 0 |
| panzoom-broad-20000 | 169.5ms / 29 | 183.6ms / 27 | 182.1ms / 29 |
| jump-broad-20000 | 300.6ms / 20 | 16.9ms / 6 | 16.9ms / 6 |
| write-after-dense-1000 | 74.3ms / 54 | 16.8ms / 0 | 16.8ms / 1 |
| write-after-dense-5000 | 379.1ms / 12 | 16.8ms / 1 | 16.8ms / 1 |
| write-short-dense-5000 | 434.3ms / 8 | 16.8ms / 0 | 16.8ms / 0 |
| write-long-dense-5000 | 413.4ms / 13 | 16.8ms / 0 | 16.8ms / 0 |
| localized-write-20000 | 848.7ms / 9 | 16.8ms / 1 | 16.8ms / 0 |
| long-run-broad-5000 (16s) | 50.3ms / 198 | 16.9ms / 26 | 16.9ms / 27 |
| dpr2-write-dense-5000 | 744.8ms / 12 | 16.8ms / 0 | 16.8ms / 0 |

100000 条 broad 平移单独运行：A 821.8ms / 8 长帧；B 233.9ms / 25 长帧；C 16.8ms / 7 长帧。C 的长帧最大 334.0ms，B 最大 300.7ms。

### 帧与绘制耗时不是一回事

以 5000 条 dense 书写为例：A 的 JS 绘制调用 p95 只有 11–15ms，但帧间隔 p95 达到 451ms；B/C 的 JS 绘制调用 p95 约 0.2–0.3ms。浏览器实际栅格化/提交发生在 Canvas 调用之外，单看 `drawMs` 会严重低估成本。输入处理、几何构建、遥测的 p95 基本在 0.1–0.2ms 量级。

## 恢复与长帧

恢复成本是本轮最重要的失败点，JS 恢复耗时和随后真正出现的帧延迟不一致：

| 场景 | B 恢复 JS / 恢复后最大帧 | C 恢复 JS / 恢复后最大帧 |
|---|---|---|
| zoom-dense-5000（1→1.5） | 7.0ms / 150.3ms | 19.4ms / 16.7ms |
| zoom-dense-20000（1→1.5） | 29.8ms / 33.4ms | 77.5ms / 768.1ms |
| write-after-dense-5000（1→1.5，随后书写） | 7.3ms / 133.6ms | 19.6ms / 334.1ms |
| panzoom-broad-20000 | 17.2ms / 300.6ms | 51.0ms / 501.0ms |

- 恢复后的最大帧来自 `postRestoreFrames` 或运行窗口内的恢复后帧；它不是 JS 调用耗时。
- `zoom-dense-5000` 两轮重复都复现了 B 的约 150ms 延迟帧，C 则没有；但 `zoom-dense-20000` 反过来：C 的约 768ms 延迟帧远差于 B。
- `write-after-dense-5000` 在恢复后立即书写时，B/C 各出现 1 个 133.6/334.1ms 长帧；1000 条时 B 无长帧、C 有 1 个 50.1ms 长帧。
- `long-run-broad-5000` 16 秒重复操作：B/C 各有 26/27 个长帧（最大约 234/201ms），p95 虽然只有 16.9ms，但并非稳定 60Hz。

## 像素质量

在稳定视口下与 A 的参考图做逐像素比较（threshold=8）：

- B：最多 52 个像素差异（0.0045%），主要来自亚像素平移后重采样；平均绝对差 ≤0.0013。
- C：最多 1231 个像素差异（0.1076%），平均绝对差 ≤0.15，最大单通道差 57；检查了 zoom 1.5 的 1035 个差异像素，只有 16 个落在瓦片边界 3px 内，未发现成片接缝。
- 没有发现笔迹缺失、重复或错位；C 在 5000 条 dense 的初始/缩放/缩小视口下也保持 <0.1% 差异。
- 交互预览代价：5000 条 dense 从 zoom1 到 1.5 的预览相对 A 有 33.5–34.1% 像素改变（平均绝对差 8.4–8.6）；恢复高清后差异回到 0–0.09%。这是允许的暂时降清晰度，但视觉代价明确。

截图产物：[write-dense-5000-A-initial.png](../experiments/artifacts/write-dense-5000-A-initial.png)、[write-dense-5000-C-initial.png](../experiments/artifacts/write-dense-5000-C-initial.png)、[write-dense-5000-C-zoom15.png](../experiments/artifacts/write-dense-5000-C-zoom15.png)。

## 内存与缓存

- DPR1 下 B 的缓存估算约 8.7MB（两张整屏画布）；C 初始 8 张 512px 瓦片约 8.1MB。
- 16 秒 broad 长跑后：B 约 8.7MB 不变；C 增至 40 张瓦片、约 40.3MB，未触发 128MB 淘汰（evictions=0）。C 的内存随访问过的瓦片增长。
- DPR2 5000 条 dense：B 约 34.9MB、C 约 32.3MB；两者在静态书写中都稳定 60Hz。
- `performance.memory.usedJSHeapSize` 快照：5000 条约 8MB，50000 条约 35MB，100000 条 broad 约 60–75MB；它不包含 Canvas 位图/GPU 内存，也不是峰值。
- JS 堆与 Canvas 缓存合计仍不是全部进程内存；本轮没有测系统级峰值，也没有触发 C 的 128MB 淘汰路径。

## 历史加载优化

对同一场景、同一 seed 比较同步生成与分块生成（分块之间用 `scheduler.yield()`；每 250 或 1000 条一段）。

| 历史 | 同步最大阻塞 | 分块-250 最大阻塞 | 同步总准备 | 分块-250 总准备 | 首次完整绘制 A/B/C（同步） |
|---|---:|---:|---:|---:|---|
| 5000 dense | 46ms | 8ms | 46ms | 47ms | 34 / 22 / 33ms |
| 20000 dense | 129ms | 8ms | 129ms | 140ms | 63 / 65 / 101ms |
| 50000 dense | 397ms | 16ms | 397ms | 326ms | 1359 / 1375 / 3611ms |
| 100000 broad | 750ms | 13ms | 750ms | 585ms | 97 / 69 / 151ms |

- 1000 条不值得分块：同步总准备约 14ms，分块-250 约 24ms，反而更慢。
- 分块能明显降低主线程单次阻塞，但不能解决 50000 条 dense 的首次完整绘制：约 1.1–3.6 秒，成为总加载时间的主要部分；总加载约 1.5–4 秒。
- 100000 条 broad 首次完整绘制约 55–152ms，因为只有约 1.4 万条可见；加载主要成本变成生成和索引。
- 加载后 JS 堆约：20000 条 19MB、50000 条 45MB、100000 条 60–75MB。Worker、渐进式瓦片/分批首次绘制尚未实现；下一步应优先研究渐进首次绘制。
- 完整原始结果：[p2-load-study.json](../experiments/results/p2-load-study.json)。

## 尝试过但更差的优化

1. **低分辨率整屏预览（0.5 / 0.25）**：用于缩放时新暴露区域，但 panzoom-broad-20000 中 B 的 p95 从约 184ms 变成 211/171ms，C 从约 182ms 变成 220/50ms（0.25 时 C 出现 62 个长帧）。已默认关闭（`previewFallbackThreshold` 设为极大值）。
2. **256px 瓦片**：pan-broad-50000 的 C p95 从 16.9ms 变为 100.2ms、长帧 6→12；zoom-dense-20000 的 C 恢复从约 77.5ms 变为 98.5ms。已恢复 512px。

两项结果保留在 `p2-raw-opt-probe*.json` 与 `p2-raw-tile256-probe.json` 中，作为负面对照。

## 推荐与边界

**建议：**

1. **A 仅保留为正确性基准**；不要用于生产大历史场景。
2. **B 作为 MVP 默认实现**：实现简单、内存固定，5000 条 dense 静止书写稳定 60Hz；适用于独立网站/嵌入组件的普通教学书写。需要接受 20000+ 条宽场景平移和缩放恢复时的长帧。
3. **C 作为大范围大历史的候选方案**：50000/100000 条 broad 平移明显优于 B；但当前同步瓦片栅格化会在新瓦片出现时卡顿，缩放恢复在 20k dense 下更差。采用 C 前应补上渐进式瓦片调度/恢复，并接受更高内存与复杂度。
4. **不要现在进入 WebGL 2 / WebGPU / Rust-Wasm 全面实验**：Canvas 2D 的静态书写和 5000 条场景已经满足 60Hz；当前失败集中在组合平移缩放、恢复和首次完整绘制。先做渐进式首次绘制、异步瓦片恢复与 Worker/OffscreenCanvas 对照；只有当这些仍不能满足 20k+ broad 组合视口时，GPU 实验才有充分依据。

**已确认：** 在给定环境、给定场景下，A/B/C 的上述帧表现、输入/几何/遥测成本、像素差异、缓存大小、分块生成对阻塞的改善，以及 B/C 在恢复和组合缩放上的长帧。

**仍是假设/未验证：** 合成历史分布对真实教学的覆盖程度；输入脚本回放对真实笔输入延迟的代表性；headless GPU 与有头显示路径的差异；120Hz 真屏、OBS、窗口尺寸变化、触摸/多浏览器/多 GPU、超过 16 秒的长跑、128MB 淘汰路径、系统级内存峰值和真实笔尖到屏幕延迟。

**需要真实设备或人工确认：** 120Hz 数位笔书写；OBS 开启时的帧表现；真实教师笔迹的分布；实际观察低清预览是否可接受；真实长时使用中的内存与帧稳定性；以及平移/缩放交互中的视觉闪烁和跟手体验。

## 文件索引

- 测量/场景/策略：`src/p2/`，页面 `p2.html`，样式 `src/p2/styles.css`
- 自动化入口：`experiments/run-p2.mjs`、`experiments/load-study.mjs`、`experiments/analyze-p2.mjs`、`experiments/p2-matrix.mjs`
- 固定输入：`experiments/inputs/real-124-pen.json`（由 P1 真实笔导出只读提取）
- 最终原始结果：[p2-raw-full.json](../experiments/results/p2-raw-full.json)（78 runs）、[p2-raw-heavy.json](../experiments/results/p2-raw-heavy.json)（100000 条）、[p2-load-study.json](../experiments/results/p2-load-study.json)
- 汇总表：[p2-summary-full.csv](../experiments/results/p2-summary-full.csv)、[p2-summary-full.json](../experiments/results/p2-summary-full.json)、[p2-summary-heavy.csv](../experiments/results/p2-summary-heavy.csv)
- 环境证据：[p2-gpu-status.json](../experiments/results/p2-gpu-status.json)
- 截图：[write-dense-5000-A-initial.png](../experiments/artifacts/write-dense-5000-A-initial.png)、[write-dense-5000-C-initial.png](../experiments/artifacts/write-dense-5000-C-initial.png)、[write-dense-5000-C-zoom15.png](../experiments/artifacts/write-dense-5000-C-zoom15.png)
- 测试：`tests/p2-core.test.js` 与原有 P1 测试；`node --test` 17/17 通过。
