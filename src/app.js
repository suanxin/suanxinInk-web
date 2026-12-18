// SPDX-License-Identifier: Apache-2.0

import { APP, HISTORY, METRICS, RENDER, REPLAY } from "./config.js";
import { LiveFreehandStroke, clampPressure, outlineFromSmoothed } from "./core/geometry.js";
import { createMetrics, histogram, metricSeries, resetMetrics, summarize, summarizeMetrics } from "./core/metrics.js";
import { generateSyntheticStrokes } from "./core/stress.js";
import { buildReplayPlan } from "./core/timeline.js";
import { Canvas2DRenderer } from "./web/canvas-renderer.js";
import { PointerInkInput } from "./web/pointer-input.js";

const UI_REFRESH_MS = 500;
const RECENT_WINDOW = 2048;
const RUN_SCHEMA = "suanxin-ink-p1-run@1";

const dom = {
  canvas: document.getElementById("ink-canvas"),
  statusText: document.getElementById("status-text"),
  statusIndicator: document.getElementById("status-indicator"),
  inputModeBadge: document.getElementById("input-mode-badge"),
  stageMeta: document.getElementById("stage-meta"),
  sceneMeta: document.getElementById("scene-meta"),
  resolutionMeta: document.getElementById("resolution-meta"),
  inkColor: document.getElementById("ink-color"),
  inkWidth: document.getElementById("ink-width"),
  inkWidthOutput: document.getElementById("ink-width-output"),
  pressureValue: document.getElementById("pressure-value"),
  pressureFill: document.getElementById("pressure-fill"),
  historyCount: document.getElementById("history-count"),
  btnLoadHistory: document.getElementById("btn-load-history"),
  btnReplay: document.getElementById("btn-replay"),
  btnClear: document.getElementById("btn-clear"),
  btnResetMetrics: document.getElementById("btn-reset-metrics"),
  btnExport: document.getElementById("btn-export"),
  metricFrameP50: document.getElementById("metric-frame-p50"),
  metricFrameP95: document.getElementById("metric-frame-p95"),
  metricFrameP99: document.getElementById("metric-frame-p99"),
  metricLongFrames: document.getElementById("metric-long-frames"),
  metricInputQueue: document.getElementById("metric-input-queue"),
  metricInputProcessing: document.getElementById("metric-input-processing"),
  metricGeometry: document.getElementById("metric-geometry"),
  metricComposite: document.getElementById("metric-composite"),
  metricDrawActive: document.getElementById("metric-draw-active"),
  statRefresh: document.getElementById("stat-refresh"),
  statScene: document.getElementById("stat-scene"),
  statRecorded: document.getElementById("stat-recorded"),
  statHistory: document.getElementById("stat-history"),
  histogramEmpty: document.getElementById("histogram-empty"),
  frameHistogram: document.getElementById("frame-histogram"),
  exportMeta: document.getElementById("export-meta"),
  metricsContextTag: document.getElementById("metrics-context-tag"),
  statCoverage: document.getElementById("stat-coverage")
};

const metrics = createMetrics(METRICS.capacity);
const state = {
  active: null,
  sceneStrokes: [],
  recordStrokes: [],
  recordingOrigin: null,
  synthetic: null,
  replay: null,
  nextStrokeId: 1,
  lastFrameNow: null,
  lastUiAt: 0,
  needsPaint: true,
  lastPressure: 0,
  lastPointerType: null,
  busy: false,
  metricsContext: "live",
  metricsRecordedStart: 0
};

let renderer = null;
let input = null;
let resizeObserver = null;

function setStatus(text, tone = "ready") {
  if (dom.statusText.textContent !== text) dom.statusText.textContent = text;
  dom.statusIndicator.dataset.tone = tone;
}

function setMetricsContext(context) {
  state.metricsContext = context;
  if (dom.metricsContextTag) {
    dom.metricsContextTag.textContent = context === "replay" ? "回放测量" : context === "mixed" ? "回放 + 书写" : "实时书写";
  }
}

function formatMs(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value < 10 ? value.toFixed(2) : value.toFixed(1);
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function nextId(prefix) {
  const id = `${prefix}-${state.nextStrokeId}`;
  state.nextStrokeId += 1;
  return id;
}

function effectivePressure(pointerType, pressure) {
  return pointerType === "pen" ? clampPressure(pressure) : 1;
}

function currentColor() {
  return dom.inkColor.value || RENDER.strokeColor;
}

function currentWidth() {
  const value = Number(dom.inkWidth.value);
  return Number.isFinite(value) ? value : RENDER.strokeWidth;
}

function recordInputQueue(handlerStart, eventTimestamp) {
  const delay = handlerStart - eventTimestamp;
  if (Number.isFinite(delay) && delay >= 0 && delay < 5000) metrics.inputQueue.add(delay);
}

function beginRealStroke(sample, info) {
  if (state.active || state.replay || state.busy) return false;
  const now = performance.now();
  if (state.recordingOrigin === null) state.recordingOrigin = now;
  const width = currentWidth();
  const color = currentColor();
  const stroke = {
    id: nextId("ink"),
    source: "real",
    pointerType: info.pointerType,
    pointerId: info.pointerId,
    color,
    width,
    startT: now - state.recordingOrigin,
    duration: 0,
    samples: [],
    outline: [],
    smoothed: []
  };
  const raw = { t: 0, x: sample.x, y: sample.y, pressure: sample.pressure };
  stroke.samples.push(raw);
  const live = new LiveFreehandStroke();
  live.begin({ x: raw.x, y: raw.y, pressure: effectivePressure(info.pointerType, raw.pressure) }, width);
  state.active = {
    replay: false,
    record: stroke,
    live,
    width,
    color,
    pointerType: info.pointerType,
    startEventTs: sample.timestamp,
    lastT: 0,
    startPerf: now
  };
  state.lastPressure = sample.pressure;
  state.lastPointerType = info.pointerType;
  state.needsPaint = true;
  return true;
}

function appendRealSamples(samples) {
  const active = state.active;
  if (!active || active.replay) return;
  for (const sample of samples) {
    if (state.active !== active) break;
    const relativeT = Math.max(active.lastT, Math.max(0, sample.timestamp - active.startEventTs));
    const raw = { t: relativeT, x: sample.x, y: sample.y, pressure: sample.pressure };
    active.record.samples.push(raw);
    active.live.pushSample({
      x: raw.x,
      y: raw.y,
      pressure: effectivePressure(active.pointerType, raw.pressure)
    });
    active.lastT = relativeT;
    state.lastPressure = sample.pressure;
    state.needsPaint = true;
  }
}

function finishActive() {
  const active = state.active;
  if (!active) return;
  const smoothed = active.live.buildSmoothed();
  let outline = active.live.buildOutline(active.width);
  if (outline.length < 3) outline = outlineFromSmoothed(smoothed, active.width);
  const stroke = active.record || {
    id: nextId("replay"),
    source: "replay",
    pointerType: active.pointerType,
    color: active.color,
    width: active.width,
    startT: 0,
    samples: []
  };
  stroke.duration = active.lastT;
  stroke.outline = outline;
  stroke.smoothed = smoothed;
  state.sceneStrokes.push(stroke);
  if (active.record) state.recordStrokes.push(stroke);
  const appendStart = performance.now();
  renderer.appendToStatic(stroke);
  metrics.staticAppend.add(performance.now() - appendStart);
  state.active = null;
  if (state.replay) state.replay.active = null;
  state.needsPaint = true;
}

function handleBegin(sample, info) {
  recordInputQueue(info.handlerStart, info.eventTimestamp);
  const started = beginRealStroke(sample, info);
  if (started && state.metricsContext === "replay") setMetricsContext("mixed");
  metrics.inputProcessing.add(performance.now() - info.handlerStart);
}

function handleSamples(samples, info) {
  recordInputQueue(info.handlerStart, info.eventTimestamp);
  if (state.active && !state.active.replay) appendRealSamples(samples);
  metrics.inputProcessing.add(performance.now() - info.handlerStart);
}

function handleEnd(sample, info) {
  recordInputQueue(info.handlerStart, info.eventTimestamp);
  if (state.active && !state.active.replay) {
    appendRealSamples([sample]);
    finishActive();
  }
  metrics.inputProcessing.add(performance.now() - info.handlerStart);
}

function handleCancel() {
  if (state.active && !state.active.replay) finishActive();
}

function beginReplayStroke(item) {
  const stroke = item.stroke;
  const first = stroke.samples[0];
  if (!first) return null;
  const live = new LiveFreehandStroke();
  live.begin({ x: first.x, y: first.y, pressure: effectivePressure(stroke.pointerType, first.pressure) }, stroke.width);
  const active = {
    replay: true,
    record: null,
    live,
    width: stroke.width,
    color: stroke.color,
    pointerType: stroke.pointerType,
    startEventTs: 0,
    lastT: first.t || 0,
    startPerf: performance.now(),
    replayItem: item
  };
  state.active = active;
  state.lastPressure = first.pressure;
  state.lastPointerType = stroke.pointerType;
  state.needsPaint = true;
  return active;
}

function appendReplaySample(sample) {
  const active = state.active;
  if (!active || !active.replay) return;
  active.live.pushSample({
    x: sample.x,
    y: sample.y,
    pressure: effectivePressure(active.pointerType, sample.pressure)
  });
  active.lastT = Math.max(active.lastT, sample.t || 0);
  state.needsPaint = true;
}

function advanceReplay(now) {
  const replay = state.replay;
  if (!replay) return;
  const elapsed = (now - replay.startedAt) * REPLAY.speed;
  let guard = 0;
  while (guard < 10000) {
    guard += 1;
    let active = state.active;
    if (!active) {
      const item = replay.plan.items[replay.nextIndex];
      if (!item) {
        state.replay = null;
        setStatus("回放完成。", "ready");
        state.lastUiAt = 0;
        break;
      }
      if (elapsed + 0.0001 < item.scheduleStart) break;
      active = beginReplayStroke(item);
      if (!active) {
        replay.nextIndex += 1;
        continue;
      }
      replay.nextIndex += 1;
      replay.sampleIndex = 1;
    }
    const item = active.replayItem;
    const stroke = item.stroke;
    const localElapsed = elapsed - item.scheduleStart;
    while (replay.sampleIndex < stroke.samples.length && stroke.samples[replay.sampleIndex].t <= localElapsed + 0.001) {
      appendReplaySample(stroke.samples[replay.sampleIndex]);
      replay.sampleIndex += 1;
    }
    if (localElapsed >= item.duration + 0.001) {
      finishActive();
      continue;
    }
    break;
  }
}

function cancelReplay() {
  if (!state.replay) return;
  state.replay = null;
  if (state.active && state.active.replay) state.active = null;
  state.needsPaint = true;
}

function clearCurrentScene() {
  state.active = null;
  state.replay = null;
  state.sceneStrokes = [];
  state.synthetic = null;
  renderer.redrawStatic([]);
}

function startReplayAll() {
  if (state.busy) return;
  if (state.replay) {
    setStatus("正在回放，请等待结束或先清空。", "warn");
    return;
  }
  if (state.active) {
    setStatus("正在书写，请先抬笔再回放。", "warn");
    return;
  }
  if (state.recordStrokes.length === 0) {
    setStatus("还没有真实笔迹可回放；先书写一条，再载入历史或回放。", "warn");
    return;
  }
  const willReplaceScene = Boolean(state.synthetic) || state.sceneStrokes.length > state.recordStrokes.length;
  if (willReplaceScene && !window.confirm("回放会清空当前场景（合成历史或已回放内容），但保留真实录制日志。继续？")) return;
  const plan = buildReplayPlan(state.recordStrokes);
  state.sceneStrokes = [];
  state.synthetic = null;
  resetMetrics(metrics);
  setMetricsContext("replay");
  state.metricsRecordedStart = state.recordStrokes.length;
  const rebuildStart = performance.now();
  renderer.redrawStatic([]);
  metrics.staticRebuild.add(performance.now() - rebuildStart);
  state.active = null;
  state.replay = { plan, startedAt: performance.now(), nextIndex: 0, sampleIndex: 0, active: null };
  state.lastUiAt = 0;
  state.needsPaint = true;
  setStatus("回放中：按原始时间间隔重放真实笔迹。", "replay");
}

function clearAll() {
  if (state.busy) return;
  if (state.active && !state.active.replay) {
    setStatus("正在书写，请先抬笔再清空。", "warn");
    return;
  }
  const hasData = state.sceneStrokes.length > 0 || state.recordStrokes.length > 0 || Boolean(state.synthetic);
  if (hasData && !window.confirm("清空当前场景、合成历史和录制日志？")) return;
  state.active = null;
  state.replay = null;
  state.busy = false;
  state.sceneStrokes = [];
  state.recordStrokes = [];
  state.synthetic = null;
  state.recordingOrigin = null;
  state.nextStrokeId = 1;
  state.lastPressure = 0;
  state.lastPointerType = null;
  renderer.redrawStatic([]);
  resetMetrics(metrics);
  setMetricsContext("live");
  state.metricsRecordedStart = 0;
  state.lastUiAt = 0;
  state.needsPaint = true;
  setStatus("已清空。", "ready");
}

function resetStatistics() {
  resetMetrics(metrics);
  setMetricsContext("live");
  state.metricsRecordedStart = state.recordStrokes.length;
  state.lastUiAt = 0;
  setStatus("性能统计已重置。", "ready");
}

async function loadHistory(count) {
  if (state.busy) return;
  if (state.active && !state.active.replay) {
    setStatus("正在书写，请先抬笔再载入历史。", "warn");
    return;
  }
  const hasData = state.sceneStrokes.length > 0 || state.recordStrokes.length > 0 || Boolean(state.synthetic);
  if (hasData && !window.confirm("载入合成历史会替换当前场景并清空真实录制日志。继续？")) return;
  state.busy = true;
  cancelReplay();
  try {
    setStatus(`正在生成 ${count} 条合成笔迹…`, "working");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const rect = dom.canvas.getBoundingClientRect();
    const width = Math.max(1, renderer.cssWidth || rect.width);
    const height = Math.max(1, renderer.cssHeight || rect.height);
    const newStrokes = count > 0
      ? generateSyntheticStrokes({ count, width, height, seed: HISTORY.seed, strokeWidth: HISTORY.strokeWidth })
      : [];
    state.sceneStrokes = newStrokes;
    state.recordStrokes = [];
    state.recordingOrigin = null;
    state.nextStrokeId = 1;
    state.lastPressure = 0;
    state.lastPointerType = null;
    state.synthetic = count > 0
      ? { count, seed: HISTORY.seed, width, height, strokeWidth: HISTORY.strokeWidth }
      : null;
    resetMetrics(metrics);
    setMetricsContext("live");
    state.metricsRecordedStart = 0;
    const rebuildStart = performance.now();
    renderer.redrawStatic(newStrokes);
    metrics.staticRebuild.add(performance.now() - rebuildStart);
    state.lastUiAt = 0;
    state.needsPaint = true;
    setStatus(count > 0 ? `已载入 ${count} 条合成历史。` : "已切换到空白场景。", "ready");
  } finally {
    state.busy = false;
  }
}

function handleResize() {
  const rect = dom.canvas.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  const dpr = Math.min(window.devicePixelRatio || 1, RENDER.maxDpr);
  const changed = Math.abs(rect.width - renderer.cssWidth) > 0.5 ||
    Math.abs(rect.height - renderer.cssHeight) > 0.5 ||
    Math.abs(dpr - renderer.dpr) > 0.001;
  if (!changed) return;
  if (state.active && state.active.replay) {
    state.active = null;
    state.replay = null;
    setStatus("窗口尺寸变化，回放已中止。", "warn");
  } else if (state.active) {
    finishActive();
  }
  renderer.resize(rect.width, rect.height, dpr);
  const rebuildStart = performance.now();
  renderer.redrawStatic(state.sceneStrokes);
  metrics.staticRebuild.add(performance.now() - rebuildStart);
  state.lastUiAt = 0;
  state.needsPaint = true;
}

function paintFrame() {
  let visual = null;
  if (state.active) {
    const geometryStart = performance.now();
    const outline = state.active.live.buildOutline(state.active.width);
    const smoothed = outline.length < 3 ? state.active.live.buildSmoothed() : null;
    metrics.geometry.add(performance.now() - geometryStart);
    visual = { outline, smoothed, width: state.active.width, color: state.active.color };
  }
  const compositeStart = performance.now();
  renderer.blitStatic();
  metrics.composite.add(performance.now() - compositeStart);
  if (visual) {
    const drawStart = performance.now();
    renderer.drawActive(visual);
    metrics.drawActive.add(performance.now() - drawStart);
  }
  state.needsPaint = false;
}

function recent(name) {
  return metrics[name].recent(RECENT_WINDOW);
}

function estimateRefreshMs() {
  const idle = summarize(recent("frameIdle"));
  if (idle.p50 !== null) return idle.p50;
  return summarize(recent("frameAll")).p50;
}

function drawHistogram(values) {
  const bars = dom.frameHistogram.children;
  if (!values || values.length === 0) {
    dom.histogramEmpty.hidden = false;
    dom.frameHistogram.hidden = true;
    return;
  }
  dom.histogramEmpty.hidden = true;
  dom.frameHistogram.hidden = false;
  const result = histogram(values, bars.length);
  let maxCount = 1;
  for (const count of result.counts) if (count > maxCount) maxCount = count;
  const span = result.max - result.min;
  for (let index = 0; index < bars.length; index++) {
    const count = result.counts[index] || 0;
    bars[index].style.height = `${Math.max(0, (count / maxCount) * 100).toFixed(2)}%`;
    const from = span === 0 ? result.min : result.min + (span * index) / bars.length;
    const to = span === 0 ? result.max : result.min + (span * (index + 1)) / bars.length;
    bars[index].title = `${from.toFixed(1)}–${to.toFixed(1)} ms · ${count} 帧`;
  }
}

function updateDashboard(now, force = false) {
  if (!force && now - state.lastUiAt < UI_REFRESH_MS) return;
  state.lastUiAt = now;
  const frameActive = summarize(recent("frameActive"));
  const refreshMs = estimateRefreshMs();
  const activeValues = recent("frameActive");
  const longFrameCount = refreshMs ? activeValues.filter((value) => value > refreshMs * 1.5).length : 0;
  setText(dom.metricFrameP50, formatMs(frameActive.p50));
  setText(dom.metricFrameP95, formatMs(frameActive.p95));
  setText(dom.metricFrameP99, formatMs(frameActive.p99));
  setText(dom.metricLongFrames, String(longFrameCount));
  setText(dom.metricInputQueue, formatMs(summarize(recent("inputQueue")).p95));
  setText(dom.metricInputProcessing, formatMs(summarize(recent("inputProcessing")).p95));
  setText(dom.metricGeometry, formatMs(summarize(recent("geometry")).p95));
  setText(dom.metricComposite, formatMs(summarize(recent("composite")).p95));
  setText(dom.metricDrawActive, formatMs(summarize(recent("drawActive")).p95));
  setText(dom.statRefresh, refreshMs ? `${(1000 / refreshMs).toFixed(1)} Hz（估）` : "—");
  const sceneCount = state.sceneStrokes.length;
  const recordedCount = state.recordStrokes.length;
  let recordedSamples = 0;
  for (const stroke of state.recordStrokes) recordedSamples += stroke.samples.length;
  setText(dom.statScene, `${sceneCount} 条`);
  setText(dom.statRecorded, `${recordedCount} 条 / ${recordedSamples} 点`);
  if (state.metricsContext === "replay") {
    setText(dom.statCoverage, "回放测量");
  } else {
    const covered = state.recordStrokes.slice(state.metricsRecordedStart);
    let coveredSamples = 0;
    for (const stroke of covered) coveredSamples += stroke.samples.length;
    setText(dom.statCoverage, `${covered.length} 条 / ${coveredSamples} 点`);
  }
  setText(dom.statHistory, state.synthetic ? `${state.synthetic.count} 条（种子 ${state.synthetic.seed}）` : "无");
  setText(dom.sceneMeta, `${sceneCount} 条笔迹 · ${recordedSamples} 个原始采样`);
  setText(dom.resolutionMeta, `${Math.round(renderer.cssWidth)} × ${Math.round(renderer.cssHeight)} CSS · DPR ${renderer.dpr.toFixed(2)}`);
  setText(dom.stageMeta, `Canvas 2D · 主线程 · ${input.supportsRaw ? "pointerrawupdate" : "pointermove"}`);
  setText(dom.pressureValue, state.lastPointerType ? state.lastPressure.toFixed(2) : "—");
  dom.pressureFill.style.width = `${Math.round(Math.min(1, Math.max(0, state.lastPressure)) * 100)}%`;
  drawHistogram(activeValues);
}

function serializeStroke(stroke) {
  return {
    id: stroke.id,
    source: stroke.source,
    pointerType: stroke.pointerType,
    color: stroke.color,
    width: stroke.width,
    startT: stroke.startT,
    duration: stroke.duration,
    samples: stroke.samples.map((sample) => ({ t: sample.t, x: sample.x, y: sample.y, pressure: sample.pressure }))
  };
}

function exportRun() {
  if (state.active || state.replay) {
    setStatus("请先结束书写或回放，再导出结果。", "warn");
    return;
  }
  const summary = summarizeMetrics(metrics);
  const frameAll = normalizeSummary(summary.frameAll);
  const frameIdle = normalizeSummary(summary.frameIdle);
  const refreshMs = frameIdle.p50 !== null ? frameIdle.p50 : frameAll.p50;
  const activeValues = metrics.frameActive.toArray();
  const longFrames = refreshMs ? activeValues.filter((value) => value > refreshMs * 1.5).length : 0;
  const memory = performance.memory ? {
    usedJSHeapSize: performance.memory.usedJSHeapSize,
    totalJSHeapSize: performance.memory.totalJSHeapSize,
    jsHeapSizeLimit: performance.memory.jsHeapSizeLimit
  } : null;
  const payload = {
    schema: RUN_SCHEMA,
    exportedAt: new Date().toISOString(),
    app: {
      name: APP.name,
      version: APP.version,
      phase: APP.phase,
      renderer: "Canvas 2D (main thread)"
    },
    browser: {
      userAgent: navigator.userAgent,
      language: navigator.language,
      platform: navigator.platform || "",
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      deviceMemory: navigator.deviceMemory || null
    },
    viewport: {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
      canvasCssWidth: renderer.cssWidth,
      canvasCssHeight: renderer.cssHeight,
      effectiveDpr: renderer.dpr,
      maxDpr: RENDER.maxDpr,
      screen: { width: window.screen.width, height: window.screen.height }
    },
    canvas: renderer.getInfo(),
    input: {
      pointerRawUpdateSupported: input.supportsRaw,
      lastPointerType: state.lastPointerType
    },
    measurement: {
      timingContext: state.metricsContext,
      inputHandlerCalls: summary.inputProcessing.total,
      recordedStrokeIndexAtMetricsReset: state.metricsRecordedStart,
      recordedStrokesSinceMetricsReset: Math.max(0, state.recordStrokes.length - state.metricsRecordedStart),
      recordedSamplesSinceMetricsReset: state.recordStrokes.slice(state.metricsRecordedStart).reduce((sum, stroke) => sum + stroke.samples.length, 0),
      description: "live = pointer input timed; replay = no pointer handlers; mixed = replay metrics followed by live input; recorded*SinceMetricsReset = which tail of recordedStrokes the live metrics cover"
    },
    memory,
    syntheticHistory: state.synthetic,
    scene: {
      visibleStrokes: state.sceneStrokes.length,
      recordedStrokes: state.recordStrokes.length,
      recordedSamples: state.recordStrokes.reduce((sum, stroke) => sum + stroke.samples.length, 0)
    },
    recordedStrokes: state.recordStrokes.map(serializeStroke),
    metrics: {
      summary,
      derived: {
        refreshMsEstimated: refreshMs,
        longFrameThresholdMs: refreshMs ? refreshMs * 1.5 : null,
        longFrameCount: longFrames,
        activeFrameCount: activeValues.length,
        frameAllCount: summary.frameAll.total
      },
      frameHistogram: histogram(activeValues, METRICS.histogramBins),
      series: metricSeries(metrics)
    },
    notes: [
      "Browser-side timings only. This is not pen-tip-to-photon latency.",
      "P1 reference: Canvas 2D main thread, real/mouse pen only, no WebGL/WebGPU/Wasm.",
      "Replay resets metrics and does not use pointer input handlers; inputQueue/inputProcessing are zero for pure replay runs.",
      "Compare runs with the same device, browser, DPR, refresh rate and history setup."
    ]
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  anchor.href = url;
  anchor.download = `suanxin-ink-p1-${timestamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setText(dom.exportMeta, `已导出 · ${new Date().toLocaleTimeString()}`);
  setStatus("实验 JSON 已导出。", "ready");
}

function normalizeSummary(summary) {
  return {
    p50: summary && Number.isFinite(summary.p50) ? summary.p50 : null
  };
}

function initHistogram() {
  for (let index = 0; index < METRICS.histogramBins; index++) {
    const bar = document.createElement("i");
    bar.className = "histogram-bar";
    dom.frameHistogram.appendChild(bar);
  }
}

function init() {
  dom.inkColor.value = RENDER.strokeColor;
  dom.inkWidth.min = String(RENDER.minStrokeWidth);
  dom.inkWidth.max = String(RENDER.maxStrokeWidth);
  dom.inkWidth.step = String(RENDER.widthStep);
  dom.inkWidth.value = String(RENDER.strokeWidth);
  dom.inkWidthOutput.textContent = `${RENDER.strokeWidth} px`;
  for (const count of HISTORY.counts) {
    const option = document.createElement("option");
    option.value = String(count);
    option.textContent = count === 0 ? "空白（0 条）" : `${count} 条合成笔迹`;
    dom.historyCount.appendChild(option);
  }
  dom.historyCount.value = String(HISTORY.defaultCount);
  initHistogram();
  renderer = new Canvas2DRenderer(dom.canvas);
  input = new PointerInkInput(dom.canvas, {
    onBegin: handleBegin,
    onSamples: handleSamples,
    onEnd: handleEnd,
    onCancel: handleCancel
  });
  input.attach();
  setText(dom.inputModeBadge, input.supportsRaw ? "pointerrawupdate · 合并采样" : "pointermove · 合并采样");
  dom.inkWidth.addEventListener("input", () => {
    dom.inkWidthOutput.textContent = `${Number(dom.inkWidth.value).toFixed(2).replace(/\.00$/, "")} px`;
  });
  dom.btnLoadHistory.addEventListener("click", () => { void loadHistory(Number(dom.historyCount.value)); });
  dom.btnReplay.addEventListener("click", startReplayAll);
  dom.btnClear.addEventListener("click", clearAll);
  dom.btnResetMetrics.addEventListener("click", resetStatistics);
  dom.btnExport.addEventListener("click", exportRun);
  resizeObserver = new ResizeObserver(handleResize);
  resizeObserver.observe(dom.canvas);
  window.addEventListener("resize", handleResize);
  setMetricsContext("live");
  setStatus("就绪：用数位笔或鼠标在纸面书写。", "ready");
  handleResize();
  requestAnimationFrame(frame);
  updateDashboard(performance.now(), true);
}

function frame(now) {
  requestAnimationFrame(frame);
  const previous = state.lastFrameNow;
  state.lastFrameNow = now;
  if (previous !== null) {
    const delta = now - previous;
    if (delta > 0 && delta < 1000) {
      metrics.frameAll.add(delta);
      if (state.active) metrics.frameActive.add(delta);
      else metrics.frameIdle.add(delta);
    }
  }
  if (state.replay) advanceReplay(now);
  if (state.active || state.needsPaint) paintFrame();
  updateDashboard(now);
}

init();
