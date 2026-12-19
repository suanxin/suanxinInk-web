// SPDX-License-Identifier: Apache-2.0

import { P2 } from "./config.js";
import { buildScene, buildSceneChunked, SpatialGrid, boundsIntersect } from "./scene.js";
import { FrameRecorder } from "./stats.js";
import { FullRedrawStrategy } from "./strategies/full-redraw.js";
import { ScreenBitmapStrategy } from "./strategies/screen-bitmap.js";
import { TileCacheStrategy } from "./strategies/tile-cache.js";
import { ProgressiveTileCacheStrategy } from "./strategies/progressive-tile-cache.js";
import { buildFixtureScript, buildShortScript, buildLongScript } from "./scripts.js";
import { ActiveWriter } from "./writer.js";
import { cloneViewport, easeInOutCubic, makeViewport, snapViewport } from "./viewport.js";
import { countVisible } from "./strategies/common.js";

const state = {
  canvas: null,
  ctx: null,
  width: P2.canvasWidth,
  height: P2.canvasHeight,
  dpr: 1,
  initialized: false,
  scene: null,
  sceneSpec: null,
  fixture: null,
  refreshMs: P2.defaultRefreshMs,
  activeRecorder: null,
  loafEntries: [],
  longTaskEntries: [],
  observersStarted: false
};

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

async function waitForStableFrames(refreshMs, required = 3, maxWaitMs = 2500) {
  let previous = await nextFrame();
  let stable = 0;
  const startedAt = performance.now();
  while (performance.now() - startedAt < maxWaitMs) {
    const now = await nextFrame();
    const dt = now - previous;
    previous = now;
    if (dt <= refreshMs * 1.5) stable += 1;
    else stable = 0;
    if (stable >= required) break;
  }
  return performance.now() - startedAt;
}

function memorySnapshot() {
  const memory = performance.memory;
  return memory ? {
    usedJSHeapSize: memory.usedJSHeapSize,
    totalJSHeapSize: memory.totalJSHeapSize,
    jsHeapSizeLimit: memory.jsHeapSizeLimit
  } : null;
}

function startObservers() {
  if (state.observersStarted || typeof PerformanceObserver === "undefined") return;
  state.observersStarted = true;
  try {
    if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.loafEntries.push({
            startTime: entry.startTime,
            duration: entry.duration,
            blockingDuration: entry.blockingDuration,
            renderStart: entry.renderStart,
            styleAndLayoutStart: entry.styleAndLayoutStart,
            firstUIEventTimestamp: entry.firstUIEventTimestamp
          });
        }
      });
      observer.observe({ type: "long-animation-frame", buffered: true });
    }
  } catch (error) {
    // LoAF is optional; frame timing still works without it.
  }
  try {
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.longTaskEntries.push({ startTime: entry.startTime, duration: entry.duration, name: entry.name });
        }
      });
      observer.observe({ type: "longtask", buffered: true });
    }
  } catch (error) {
    // Long Task is optional too.
  }
}

export function isInitialized() {
  return state.initialized;
}

export async function init(options = {}) {
  const canvas = document.getElementById("p2-canvas");
  if (!canvas) throw new Error("missing #p2-canvas");
  state.canvas = canvas;
  state.width = options.width || P2.canvasWidth;
  state.height = options.height || P2.canvasHeight;
  state.dpr = options.dpr || window.devicePixelRatio || 1;
  canvas.style.width = state.width + "px";
  canvas.style.height = state.height + "px";
  canvas.width = Math.max(1, Math.round(state.width * state.dpr));
  canvas.height = Math.max(1, Math.round(state.height * state.dpr));
  state.ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
  if (!state.ctx) throw new Error("2D canvas context unavailable");
  if (!state.visibilityBound) {
    state.visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (state.activeRecorder) state.activeRecorder.noteVisibility(document.visibilityState);
    });
  }
  startObservers();
  state.initialized = true;
  state.scene = null;
  state.sceneSpec = null;
  return { width: state.width, height: state.height, dpr: state.dpr, canvasWidth: canvas.width, canvasHeight: canvas.height };
}

export async function getEnvironment() {
  if (!state.initialized) throw new Error("P2Lab.init() first");
  const glCanvas = document.createElement("canvas");
  let webgl = null;
  try {
    const gl = glCanvas.getContext("webgl2", { powerPreference: "high-performance" });
    if (gl) {
      const extension = gl.getExtension("WEBGL_debug_renderer_info");
      webgl = {
        vendor: gl.getParameter(gl.VENDOR),
        renderer: gl.getParameter(gl.RENDERER),
        unmaskedVendor: extension ? gl.getParameter(extension.UNMASKED_VENDOR_WEBGL) : null,
        unmaskedRenderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null
      };
    }
  } catch (error) {
    webgl = { error: String(error) };
  }
  let webgpu = null;
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      webgpu = adapter ? {
        info: adapter.info ? {
          vendor: adapter.info.vendor,
          architecture: adapter.info.architecture,
          device: adapter.info.device,
          description: adapter.info.description
        } : null,
        features: Array.from(adapter.features || []).slice(0, 12)
      } : null;
    } catch (error) {
      webgpu = { error: String(error) };
    }
  }
  return {
    userAgent: navigator.userAgent,
    language: navigator.language,
    platform: navigator.platform,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: navigator.deviceMemory || null,
    devicePixelRatio: window.devicePixelRatio,
    screen: { width: screen.width, height: screen.height },
    canvas: {
      cssWidth: state.width,
      cssHeight: state.height,
      pixelWidth: state.canvas.width,
      pixelHeight: state.canvas.height,
      contextAttributes: state.ctx.getContextAttributes ? state.ctx.getContextAttributes() : null
    },
    webgl,
    webgpu,
    performanceMemory: memorySnapshot(),
    observerTypes: typeof PerformanceObserver === "undefined" ? [] : PerformanceObserver.supportedEntryTypes
  };
}

export async function calibrateRefresh(sampleCount = 45) {
  const deltas = [];
  await new Promise((resolve) => {
    let previous = null;
    let count = 0;
    function tick(now) {
      if (previous !== null) deltas.push(now - previous);
      previous = now;
      count += 1;
      if (count >= sampleCount) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  const sorted = deltas.slice().sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : P2.defaultRefreshMs;
  const refreshMs = median > 1 && median < 100 ? median : P2.defaultRefreshMs;
  state.refreshMs = refreshMs;
  return {
    refreshMs,
    estimatedHz: 1000 / refreshMs,
    sampleCount: deltas.length,
    p50: median,
    min: sorted.length ? sorted[0] : null,
    max: sorted.length ? sorted[sorted.length - 1] : null
  };
}

export async function prepareScene(spec = {}) {
  if (!state.initialized) throw new Error("P2Lab.init() first");
  const count = Math.max(0, Math.floor(spec.count || 0));
  const distribution = spec.distribution || "dense";
  const seed = spec.seed ?? P2.sceneSeed;
  const startedAt = performance.now();
  const built = buildScene({
    count, distribution, seed,
    width: state.width, height: state.height,
    strokeWidth: P2.strokeWidth,
    colors: P2.colors
  });
  const indexStartedAt = performance.now();
  const grid = new SpatialGrid(built.strokes, P2.gridCellSize);
  const indexBuildMs = performance.now() - indexStartedAt;
  state.scene = { strokes: built.strokes, grid };
  state.sceneSpec = { count, distribution, seed };
  const visibleStartedAt = performance.now();
  const visibleInitial = countVisible(state.scene, [], makeViewport(0, 0, 1), state.width, state.height);
  const visibleCountMs = performance.now() - visibleStartedAt;
  const totalPrepareMs = performance.now() - startedAt;
  return {
    sceneSpec: state.sceneSpec,
    mode: "sync",
    generationMs: built.generationMs,
    indexBuildMs,
    visibleCountMs,
    maxBlockMs: totalPrepareMs,
    totalPrepareMs,
    sceneStats: built.stats,
    gridCells: grid.cells.size,
    visibleInitial,
    memoryAfter: memorySnapshot()
  };
}

export async function prepareSceneChunked(spec = {}, options = {}) {
  if (!state.initialized) throw new Error("P2Lab.init() first");
  const count = Math.max(0, Math.floor(spec.count || 0));
  const distribution = spec.distribution || "dense";
  const seed = spec.seed ?? P2.sceneSeed;
  const chunkSize = options.chunkSize || 250;
  const yieldMode = options.yieldMode || (typeof scheduler !== "undefined" && typeof scheduler.yield === "function" ? "scheduler" : "timeout");
  const yieldFn = yieldMode === "scheduler" ? () => scheduler.yield() : () => new Promise((resolve) => setTimeout(resolve, 0));
  const startedAt = performance.now();
  const built = await buildSceneChunked({
    count, distribution, seed,
    width: state.width, height: state.height,
    strokeWidth: P2.strokeWidth,
    colors: P2.colors
  }, { chunkSize, yieldFn });
  const indexStartedAt = performance.now();
  const grid = new SpatialGrid(built.strokes, P2.gridCellSize);
  const indexBuildMs = performance.now() - indexStartedAt;
  state.scene = { strokes: built.strokes, grid };
  state.sceneSpec = { count, distribution, seed };
  const visibleStartedAt = performance.now();
  const visibleInitial = countVisible(state.scene, [], makeViewport(0, 0, 1), state.width, state.height);
  const visibleCountMs = performance.now() - visibleStartedAt;
  const totalPrepareMs = performance.now() - startedAt;
  return {
    sceneSpec: state.sceneSpec,
    mode: "chunked",
    chunkSize,
    yieldMode,
    chunkCount: built.chunkCount,
    generationMs: built.generationMs,
    maxChunkMs: built.maxChunkMs,
    indexBuildMs,
    visibleCountMs,
    maxBlockMs: Math.max(built.maxChunkMs, indexBuildMs, visibleCountMs),
    totalPrepareMs,
    sceneStats: built.stats,
    gridCells: grid.cells.size,
    visibleInitial,
    memoryAfter: memorySnapshot()
  };
}

function scriptNameFor(scenario) {
  if (scenario === "write-sustained") return "fixture-12";
  if (scenario === "write-after-viewport") return "fixture-6";
  if (scenario === "write-short") return "short";
  if (scenario === "write-long") return "long";
  return null;
}

async function getScript(name) {
  if (name === "short") return buildShortScript({ width: state.width, height: state.height, seed: P2.sceneSeed });
  if (name === "long") return buildLongScript({ width: state.width, height: state.height, seed: P2.sceneSeed });
  if (name && name.startsWith("fixture-")) {
    if (!state.fixture) {
      const response = await fetch("/experiments/inputs/real-124-pen.json");
      if (!response.ok) throw new Error("missing real pen fixture: " + response.status);
      state.fixture = await response.json();
    }
    const firstN = Number(name.split("-")[1]) || 12;
    return buildFixtureScript(state.fixture, { firstN, width: state.width, height: state.height });
  }
  return null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function jumpPositions(width, height) {
  return [
    { cx: 0, cy: 0, zoom: 1 },
    { cx: width * 1.0, cy: 0, zoom: 1 },
    { cx: -width * 0.9, cy: height * 0.6, zoom: 1 },
    { cx: 0, cy: 0, zoom: 1.8 },
    { cx: width * 0.8, cy: -height * 0.6, zoom: 0.8 },
    { cx: -width * 0.8, cy: height * 0.4, zoom: 1.2 },
    { cx: 0, cy: 0, zoom: 1 }
  ];
}

function planScenario(scenario, elapsed, durationMs, width, height) {
  const initial = { viewport: makeViewport(0, 0, 1), gestureActive: false, jumpIndex: -1 };
  if (scenario === "write-sustained" || scenario === "write-short" || scenario === "write-long") return initial;
  if (scenario === "write-after-viewport") {
    const gestureDuration = 1500;
    if (elapsed < gestureDuration) {
      const p = easeInOutCubic(elapsed / gestureDuration);
      return { viewport: makeViewport(0, 0, 1 + 0.5 * p), gestureActive: true, jumpIndex: -1 };
    }
    return { viewport: makeViewport(0, 0, 1.5), gestureActive: false, jumpIndex: -1 };
  }
  const progress = durationMs > 0 ? Math.min(1, Math.max(0, elapsed / durationMs)) : 0;
  const phase = progress * Math.PI * 2;
  if (scenario === "pan-horizontal") return { viewport: makeViewport(Math.sin(phase) * width * 1.1, 0, 1), gestureActive: true, jumpIndex: -1 };
  if (scenario === "pan-vertical") return { viewport: makeViewport(0, Math.sin(phase) * height * 1.1, 1), gestureActive: true, jumpIndex: -1 };
  if (scenario === "pan-diagonal") return { viewport: makeViewport(Math.sin(phase) * width * 0.95, Math.sin(phase) * height * 0.95, 1), gestureActive: true, jumpIndex: -1 };
  if (scenario === "zoom") {
    const zoom = Math.pow(2, 0.585 * progress + Math.sin(progress * Math.PI * 4));
    return { viewport: makeViewport(0, 0, zoom), gestureActive: true, jumpIndex: -1 };
  }
  if (scenario === "pan-zoom") {
    return {
      viewport: makeViewport(Math.sin(phase) * width * 0.85, Math.sin(phase * 0.75 + 0.3) * height * 0.55, Math.pow(2, Math.sin(phase * 0.6) * 0.8)),
      gestureActive: true,
      jumpIndex: -1
    };
  }
  if (scenario === "rapid-reversal") {
    // Rapidly reversing pan+zoom directions (triangle/sawtooth-like reversals)
    const rev = Math.sin(phase * 3) * (1 - 0.3 * Math.cos(phase * 5));
    const revY = Math.cos(phase * 2.5) * Math.sin(phase * 4) * 0.6;
    const z = Math.pow(2, Math.sin(phase * 3.5) * 0.7);
    return {
      viewport: makeViewport(rev * width * 0.75, revY * height * 0.6, z),
      gestureActive: true,
      jumpIndex: -1
    };
  }
  if (scenario === "jump") {
    const jumps = jumpPositions(width, height);
    const index = Math.min(jumps.length - 1, Math.floor(elapsed / 500));
    const jump = jumps[index];
    return { viewport: makeViewport(jump.cx, jump.cy, jump.zoom), gestureActive: false, jumpIndex: index };
  }
  if (scenario === "long-run") {
    const cycleMs = 8000;
    const local = elapsed % cycleMs;
    if (local < 3500) {
      const p = local / 3500;
      return { viewport: makeViewport(Math.sin(p * Math.PI * 2) * width * 1.1, Math.sin(p * Math.PI * 4) * height * 0.4, 1), gestureActive: true, jumpIndex: -1 };
    }
    if (local < 7000) {
      const p = (local - 3500) / 3500;
      return { viewport: makeViewport(0, 0, Math.pow(2, Math.sin(p * Math.PI * 2) * 1.0)), gestureActive: true, jumpIndex: -1 };
    }
    return { viewport: makeViewport(0, 0, 1), gestureActive: false, jumpIndex: -1 };
  }
  return initial;
}

export async function runScenario(config = {}) {
  if (!state.initialized) throw new Error("P2Lab.init() first");
  if (!state.scene) throw new Error("P2Lab.prepareScene() first");
  const scenario = config.scenario || "write-sustained";
  const strategyName = config.strategy || "A";
  const Strategy = strategyName === "A" ? FullRedrawStrategy
    : strategyName === "B" ? ScreenBitmapStrategy
    : strategyName === "C" ? TileCacheStrategy
    : strategyName === "D" ? ProgressiveTileCacheStrategy
    : null;
  if (!Strategy) throw new Error("unknown strategy: " + strategyName);
  const width = state.width;
  const height = state.height;
  const dpr = state.dpr;
  const refreshMs = config.refreshMs || state.refreshMs || P2.defaultRefreshMs;
  const script = await getScript(config.inputScript || scriptNameFor(scenario));
  const scriptOffset = scenario === "write-after-viewport" ? 1500 : 0;
  const durationMs = config.durationMs ?? (script ? scriptOffset + script.durationMs + 60 : 4000);
  const strategy = new Strategy({ canvas: state.canvas, ctx: state.ctx, scene: state.scene, width, height, dpr, ...(config.strategyOptions || {}) });
  const initialViewport = snapViewport(makeViewport(0, 0, 1), width, height, dpr);
  const warmupFrames = config.warmupFrames ?? P2.warmupFrames;
  const warmupDraws = [];
  for (let index = 0; index < warmupFrames; index++) {
    const startedAt = performance.now();
    strategy.render(initialViewport, null, [], false);
    warmupDraws.push(performance.now() - startedAt);
    await nextFrame();
  }
  const warmupSettleMs = await waitForStableFrames(refreshMs);
  const writer = script ? new ActiveWriter(script, width, height) : null;
  const recorder = new FrameRecorder({ refreshMs, longFrameFactor: P2.longFrameFactor, stallThresholdMs: P2.stallThresholdMs });
  const loafStart = state.loafEntries.length;
  const longTaskStart = state.longTaskEntries.length;
  const memoryBefore = memorySnapshot();
  const visibleStart = countVisible(state.scene, writer ? writer.dynamicStrokes : [], initialViewport, width, height);
  const firstNow = await nextFrame();
  recorder.begin(firstNow, document.visibilityState);
  state.activeRecorder = recorder;
  let now = firstNow;
  let previousGesture = false;
  let previousJumpIndex = -1;
  let lastPlan = null;
  let lastActive = null;
  let lastFrameNow = firstNow;
  let lastRenderMs = 0;
  const restoreEvents = [];
  const jumpEvents = [];
  while (true) {
    const elapsed = now - firstNow;
    const plan = planScenario(scenario, elapsed, durationMs, width, height);
    plan.viewport = snapViewport(plan.viewport, width, height, dpr);
    if (previousGesture && !plan.gestureActive) {
      const result = strategy.finishInteraction(plan.viewport, writer ? writer.dynamicStrokes : []);
      restoreEvents.push({ elapsed, ...result });
    }
    let active = null;
    let inputWorkMs = 0;
    let geometryMs = 0;
    if (writer) {
      const writerElapsed = elapsed - scriptOffset;
      if (writerElapsed >= 0) {
        active = writer.advance(writerElapsed);
        inputWorkMs = writer.lastInputWorkMs;
        geometryMs = writer.lastGeometryMs;
        for (const stroke of writer.lastCommitted) strategy.addDynamicStroke(stroke, plan.viewport);
      }
    }
    const drawStartedAt = performance.now();
    strategy.render(plan.viewport, active, writer ? writer.dynamicStrokes : [], plan.gestureActive);
    const drawMs = performance.now() - drawStartedAt;
    lastRenderMs = drawMs;
    lastActive = active;
    if (plan.jumpIndex >= 0 && plan.jumpIndex !== previousJumpIndex) {
      jumpEvents.push({ elapsed, index: plan.jumpIndex, viewport: cloneViewport(plan.viewport), drawMs });
      previousJumpIndex = plan.jumpIndex;
    }
    const telemetryStartedAt = performance.now();
    recorder.noteFrame(now, {
      drawMs,
      inputWorkMs,
      geometryMs,
      hasInput: Boolean(writer),
      hasGeometry: Boolean(writer),
      vectorStrokes: strategy.lastVectorStrokesDrawn ?? null,
      reuseRatio: strategy.lastCacheReuseRatio ?? null
    });
    recorder.telemetrySamples.push(performance.now() - telemetryStartedAt);
    previousGesture = plan.gestureActive;
    lastPlan = plan;
    lastFrameNow = now;
    if (elapsed >= durationMs) break;
    now = await nextFrame();
  }
  // P2.1: Flush one trailing rAF so the final frame's draw work and resulting dt are recorded.
  const flushNow = await nextFrame();
  recorder.noteFrame(flushNow, { isFlush: true });
  recorder.finish(flushNow);
  state.activeRecorder = null;
  let afterRunRestore = false;
  if (lastPlan && lastPlan.gestureActive) {
    const result = strategy.finishInteraction(lastPlan.viewport, writer ? writer.dynamicStrokes : []);
    restoreEvents.push({ elapsed: durationMs, ...result, afterRun: true });
    afterRunRestore = result.rebuilt || result.ms > 0;
  }
  let postRestoreRenderMs = 0;
  if (lastPlan) {
    const startedAt = performance.now();
    strategy.render(lastPlan.viewport, lastActive, writer ? writer.dynamicStrokes : [], false);
    postRestoreRenderMs = performance.now() - startedAt;
  }
  const postRestoreFrames = [];
  let progressiveConvergeFrames = 0;
  let progressiveConvergeMs = 0;
  if (afterRunRestore || (strategy.hasPendingWork && strategy.hasPendingWork())) {
    const convergeStart = performance.now();
    let previous = flushNow;
    let idleAfterConverge = 0;
    const maxPostFrames = 60;
    for (let index = 0; index < maxPostFrames; index++) {
      const nextNow = await nextFrame();
      let stepDrawMs = null;
      const hadPending = Boolean(strategy.hasPendingWork && strategy.hasPendingWork());
      if (hadPending && lastPlan) {
        const s0 = performance.now();
        strategy.render(lastPlan.viewport, null, writer ? writer.dynamicStrokes : [], false);
        stepDrawMs = performance.now() - s0;
        progressiveConvergeFrames += 1;
        progressiveConvergeMs = performance.now() - convergeStart;
        idleAfterConverge = 0;
      } else {
        idleAfterConverge += 1;
      }
      const pendingAfter = Boolean(strategy.hasPendingWork && strategy.hasPendingWork());
      postRestoreFrames.push({ dt: nextNow - previous, drawMs: stepDrawMs, pendingAfter });
      previous = nextNow;
      // P2.2 Fix: Always observe >= 2 idle rAFs AFTER the final tile submission so trailing stall is never missed.
      if (!pendingAfter && idleAfterConverge >= 2) break;
    }
  }
  const summary = recorder.summary();
  const strategyStats = strategy.getStats();
  const visibleEnd = countVisible(state.scene, writer ? writer.dynamicStrokes : [], lastPlan ? lastPlan.viewport : initialViewport, width, height);
  const memoryAfter = memorySnapshot();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const loafEntries = state.loafEntries.slice(loafStart).filter((entry) => entry.startTime >= summary.startedAt);
  const longTaskEntries = state.longTaskEntries.slice(longTaskStart).filter((entry) => entry.startTime >= summary.startedAt);
  const result = {
    scenario,
    strategy: strategyName,
    config: { durationMs, refreshMs, warmupFrames, scriptOffset, scriptName: script ? script.name : null },
    sceneSpec: state.sceneSpec,
    durationMs: summary.durationMs,
    frameSummary: summary,
    strategyStats,
    visible: { start: visibleStart, end: visibleEnd },
    input: writer ? { samplesFed: writer.samplesFed, inputCalls: writer.inputCalls, strokesCompleted: writer.strokesCompleted, dynamicStrokes: writer.dynamicStrokes.length, scriptDurationMs: script.durationMs } : null,
    restoreEvents,
    jumpEvents,
    warmupDraws,
    warmupSettleMs,
    postRestoreRenderMs,
    postRestoreFrames,
    lastRenderMs,
    finalViewport: lastPlan ? cloneViewport(lastPlan.viewport) : null,
    progressiveConvergeFrames,
    progressiveConvergeMs,
    memoryBefore,
    memoryAfter,
    loafEntries,
    longTaskEntries,
    raw: {
      frames: recorder.frames,
      drawSamples: recorder.drawSamples,
      inputWorkSamples: recorder.inputWorkSamples,
      geometrySamples: recorder.geometrySamples,
      telemetrySamples: recorder.telemetrySamples
    }
  };
  strategy.dispose();
  return result;
}

function comparePixels(reference, candidate, threshold = 8) {
  const pixels = reference.length / 4;
  let changed = 0;
  let sum = 0;
  let max = 0;
  for (let index = 0; index < reference.length; index += 4) {
    const d = Math.max(
      Math.abs(reference[index] - candidate[index]),
      Math.abs(reference[index + 1] - candidate[index + 1]),
      Math.abs(reference[index + 2] - candidate[index + 2]),
      Math.abs(reference[index + 3] - candidate[index + 3])
    );
    sum += d;
    if (d > max) max = d;
    if (d > threshold) changed += 1;
  }
  return {
    totalPixels: pixels,
    changedPixels: changed,
    changedPercent: pixels ? changed / pixels * 100 : 0,
    meanAbsDiff: pixels ? sum / pixels : 0,
    maxAbsDiff: max,
    threshold
  };
}

function getCanvasPixels() {
  return state.ctx.getImageData(0, 0, state.canvas.width, state.canvas.height).data;
}

function countInkPixels(pixels) {
  // The paper is #fbf8ef. Count pixels that are clearly not paper.
  let count = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] < 235 || pixels[index + 1] < 232 || pixels[index + 2] < 224) count += 1;
  }
  return count;
}

/**
 * Time the first render of the current scene, separating JS command submission,
 * subsequent rAF ticks, and synchronous backing-store pixel readback flush.
 * None of these is external photon-to-glass display latency.
 */
export async function measureFirstPaint(strategyName, strategyOptions = {}) {
  if (!state.initialized || !state.scene) throw new Error("P2Lab.init() and prepareScene() first");
  const Strategy = strategyName === "A" ? FullRedrawStrategy
    : strategyName === "B" ? ScreenBitmapStrategy
    : strategyName === "C" ? TileCacheStrategy
    : ProgressiveTileCacheStrategy;
  const constructedAt = performance.now();
  const strategy = new Strategy({ canvas: state.canvas, ctx: state.ctx, scene: state.scene, width: state.width, height: state.height, dpr: state.dpr, ...strategyOptions });
  const constructedMs = performance.now() - constructedAt;
  const viewport = snapViewport(makeViewport(0, 0, 1), state.width, state.height, state.dpr);
  const renderStartedAt = performance.now();
  strategy.render(viewport, null, [], false);
  const jsSubmitMs = performance.now() - renderStartedAt;
  await nextFrame();
  const firstRafAt = performance.now();
  await nextFrame();
  const secondRafAt = performance.now();
  const readbackStart = performance.now();
  state.ctx.getImageData(0, 0, 1, 1);
  const pixelReadbackMs = performance.now() - readbackStart;
  const inkPixels = countInkPixels(getCanvasPixels());
  const stats = strategy.getStats();
  strategy.dispose();
  return {
    strategy: strategyName,
    constructedMs,
    jsSubmitMs,
    renderMs: jsSubmitMs,
    firstRafWaitMs: Math.max(0, firstRafAt - renderStartedAt - jsSubmitMs),
    secondRafWaitMs: Math.max(0, secondRafAt - firstRafAt),
    pixelReadbackMs,
    totalToSecondRafMs: secondRafAt - constructedAt,
    inkPixels,
    note: "jsSubmitMs=JS command recording; first/secondRafWaitMs=rAF ticks; pixelReadbackMs=forced sync wait + 1x1 pixel readback (includes wait/readback overhead, not pure rasterization or photon latency)",
    stats,
    memoryAfter: memorySnapshot()
  };
}

export async function qualityCheck(options = {}) {
  if (!state.initialized) throw new Error("P2Lab.init() first");
  if (!state.scene) throw new Error("P2Lab.prepareScene() first");
  const viewports = (options.viewports || [
    makeViewport(0, 0, 1),
    makeViewport(state.width * 0.6, 0, 1),
    makeViewport(0, 0, 1.5),
    makeViewport(0, 0, 0.75)
  ]).map((viewport) => snapViewport(viewport, state.width, state.height, state.dpr));
  const references = [];
  const results = [];
  for (const strategyName of ["A", "B", "C"]) {
    const Strategy = strategyName === "A" ? FullRedrawStrategy : strategyName === "B" ? ScreenBitmapStrategy : TileCacheStrategy;
    const strategy = new Strategy({ canvas: state.canvas, ctx: state.ctx, scene: state.scene, width: state.width, height: state.height, dpr: state.dpr });
    strategy.render(snapViewport(makeViewport(0, 0, 1), state.width, state.height, state.dpr), null, [], false);
    for (let index = 0; index < viewports.length; index++) {
      const viewport = viewports[index];
      strategy.render(viewport, null, [], false);
      const pixels = getCanvasPixels();
      if (strategyName === "A") {
        references[index] = pixels.slice();
        results.push({ viewport: cloneViewport(viewport), strategy: "A", inkPixels: countInkPixels(pixels), diff: null });
      } else {
        const reference = references[index];
        results.push({
          viewport: cloneViewport(viewport),
          strategy: strategyName,
          inkPixels: countInkPixels(pixels),
          diff: comparePixels(reference, pixels, options.threshold ?? 8)
        });
      }
    }
    strategy.dispose();
  }
  return { viewports: viewports.map(cloneViewport), results };
}

/** Capture one settled strategy view as a PNG data URL for visual artifacts. */
export async function capturePng(strategyName, viewport) {
  if (!state.initialized || !state.scene) throw new Error("P2Lab.init() and prepareScene() first");
  const Strategy = strategyName === "A" ? FullRedrawStrategy : strategyName === "B" ? ScreenBitmapStrategy : TileCacheStrategy;
  const strategy = new Strategy({ canvas: state.canvas, ctx: state.ctx, scene: state.scene, width: state.width, height: state.height, dpr: state.dpr });
  strategy.render(snapViewport(viewport, state.width, state.height, state.dpr), null, [], false);
  const dataUrl = state.canvas.toDataURL("image/png");
  strategy.dispose();
  return dataUrl;
}

export async function previewQualityCheck(options = {}) {
  if (!state.initialized || !state.scene) throw new Error("P2Lab.init() and prepareScene() first");
  const from = snapViewport(options.from || makeViewport(0, 0, 1), state.width, state.height, state.dpr);
  const to = snapViewport(options.to || makeViewport(0, 0, 1.5), state.width, state.height, state.dpr);
  const strategies = {};
  for (const name of ["A", "B", "C"]) {
    const Strategy = name === "A" ? FullRedrawStrategy : name === "B" ? ScreenBitmapStrategy : TileCacheStrategy;
    const strategy = new Strategy({ canvas: state.canvas, ctx: state.ctx, scene: state.scene, width: state.width, height: state.height, dpr: state.dpr });
    strategy.render(from, null, [], false);
    strategy.render(to, null, [], true);
    const preview = getCanvasPixels().slice();
    const restoreStartedAt = performance.now();
    const restore = strategy.finishInteraction(to, []);
    const restoreMs = performance.now() - restoreStartedAt;
    strategy.render(to, null, [], false);
    const settled = getCanvasPixels().slice();
    strategies[name] = { strategy, preview, settled, restore, restoreMs };
  }
  const reference = strategies.A.preview;
  const result = { from: cloneViewport(from), to: cloneViewport(to), results: {} };
  for (const name of ["A", "B", "C"]) {
    const entry = strategies[name];
    result.results[name] = {
      previewDiff: comparePixels(reference, entry.preview, options.threshold ?? 8),
      settledDiff: comparePixels(reference, entry.settled, options.threshold ?? 8),
      restoreMs: entry.restoreMs,
      restore: entry.restore,
      stats: entry.strategy.getStats()
    };
    entry.strategy.dispose();
  }
  return result;
}


/** Run an exact fixed sequence of viewports across one strategy for equal-work comparison. */
export async function runFixedSequence({ strategy: strategyName = "A", viewports = [], gestureActive = true, strategyOptions = {} } = {}) {
  if (!state.initialized || !state.scene) throw new Error("P2Lab.init() and prepareScene() first");
  const Strategy = strategyName === "A" ? FullRedrawStrategy
    : strategyName === "B" ? ScreenBitmapStrategy
    : strategyName === "C" ? TileCacheStrategy
    : ProgressiveTileCacheStrategy;
  const width = state.width, height = state.height, dpr = state.dpr;
  const strategy = new Strategy({ canvas: state.canvas, ctx: state.ctx, scene: state.scene, width, height, dpr, ...strategyOptions });
  const initialViewport = snapViewport(makeViewport(0, 0, 1), width, height, dpr);
  strategy.render(initialViewport, null, [], false);
  await nextFrame();
  const refreshMs = state.refreshMs || P2.defaultRefreshMs;
  const recorder = new FrameRecorder({ refreshMs, longFrameFactor: P2.longFrameFactor, stallThresholdMs: P2.stallThresholdMs });
  const firstNow = await nextFrame();
  recorder.begin(firstNow, document.visibilityState);
  let now = firstNow;
  for (let i = 0; i < viewports.length; i++) {
    const vp = snapViewport(viewports[i], width, height, dpr);
    const t0 = performance.now();
    strategy.render(vp, null, [], gestureActive);
    const drawMs = performance.now() - t0;
    recorder.noteFrame(now, {
      drawMs,
      vectorStrokes: strategy.lastVectorStrokesDrawn ?? null,
      reuseRatio: strategy.lastCacheReuseRatio ?? null
    });
    now = await nextFrame();
  }
  recorder.noteFrame(now, { isFlush: true });
  recorder.finish(now);
  const summary = recorder.summary();
  const stats = strategy.getStats();
  const finalViewport = viewports.length ? snapViewport(viewports[viewports.length - 1], width, height, dpr) : initialViewport;
  const visibleEnd = countVisible(state.scene, [], finalViewport, width, height);
  strategy.dispose();
  return { strategy: strategyName, stepCount: viewports.length, frameSummary: summary, strategyStats: stats, finalViewport: cloneViewport(finalViewport), visibleEnd };
}

export function getStatus() {
  return {
    initialized: state.initialized,
    width: state.width,
    height: state.height,
    dpr: state.dpr,
    hasScene: Boolean(state.scene),
    sceneSpec: state.sceneSpec,
    refreshMs: state.refreshMs
  };
}

if (typeof window !== "undefined") {
  window.P2Lab = { init, isInitialized, getEnvironment, calibrateRefresh, prepareScene, prepareSceneChunked, measureFirstPaint, runScenario, runFixedSequence, qualityCheck, previewQualityCheck, capturePng, getStatus };
}