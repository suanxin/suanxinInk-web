// SPDX-License-Identifier: Apache-2.0
// P2.2 Performance Benchmark, Honest Cold-Start Overview Cost, and 2-Minute Endurance + Eviction Suite

import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/pw-p21/node_modules/playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_RESULTS = path.join(ROOT, "experiments/results/p22");
const OUT_ARTIFACTS = path.join(ROOT, "experiments/artifacts/p22");
fs.mkdirSync(OUT_RESULTS, { recursive: true });
fs.mkdirSync(OUT_ARTIFACTS, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function savePng(dataUrl, fp) {
  fs.writeFileSync(fp, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
}

async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.route("http://p2lab.test/**", (route) => {
      const u = new URL(route.request().url());
      const fp = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname);
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp)) return route.fulfill({ status: 404, body: "Not found" });
      route.fulfill({ status: 200, contentType: MIME[path.extname(fp)] || "application/octet-stream", body: fs.readFileSync(fp) });
    });
    await page.goto("http://p2lab.test/p2.html", { waitUntil: "load" });
    await page.evaluate(() => window.P2Lab.init({ width: 1478, height: 773.75, dpr: 1 }));
    const env = await page.evaluate(() => window.P2Lab.getEnvironment());
    const refresh = await page.evaluate(() => window.P2Lab.calibrateRefresh(45));

    const report = { env, refresh, firstPaint: [], fixedSequence: [], matrix: [], endurance2Min: null };

    // === 0. Capture A vs D screenshots at exact P2.1 failure frames (pan-zoom f30, rapid-reversal f4) ===
    const keyPngs = await page.evaluate(async () => {
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      const built = buildScene({ count: 20000, distribution: "broad", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene = { strokes: built.strokes, grid: new SpatialGrid(built.strokes, P2.gridCellSize) };
      const vInit = snapViewport(makeViewport(0, 0, 1), w, h, dpr);

      const p30 = 30 / 40, ph30 = p30 * Math.PI * 2;
      const vpPZ30 = snapViewport(makeViewport(Math.sin(ph30) * w * 0.85, Math.sin(ph30 * 0.75 + 0.3) * h * 0.55, Math.pow(2, Math.sin(ph30 * 0.6) * 0.8)), w, h, dpr);

      const p4 = 4 / 40, ph4 = p4 * Math.PI * 2;
      const vpRR4 = snapViewport(makeViewport(
        Math.sin(ph4 * 3) * (1 - 0.3 * Math.cos(ph4 * 5)) * w * 0.75,
        Math.cos(ph4 * 2.5) * Math.sin(ph4 * 4) * 0.6 * h * 0.6,
        Math.pow(2, Math.sin(ph4 * 3.5) * 0.7)
      ), w, h, dpr);

      const out = {};
      const a = new FullRedrawStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      a.render(vpPZ30, null, [], true); out["panzoom-f30-A"] = canvas.toDataURL("image/png");
      a.render(vpRR4, null, [], true); out["rapid-reversal-f4-A"] = canvas.toDataURL("image/png");
      a.dispose();

      const d = new ProgressiveTileCacheStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      d.render(vInit, null, [], false);
      d.render(vpPZ30, null, [], true); out["panzoom-f30-D"] = canvas.toDataURL("image/png");
      d.render(vpRR4, null, [], true); out["rapid-reversal-f4-D"] = canvas.toDataURL("image/png");
      d.dispose();
      return out;
    });
    for (const [k, url] of Object.entries(keyPngs)) savePng(url, path.join(OUT_ARTIFACTS, `${k}.png`));

    // === 1. Honest Cold-Start / First Paint across 5k dense, 20k broad, 50k broad ===
    for (const sc of [
      { id: "5k-dense", count: 5000, dist: "dense" },
      { id: "20k-broad", count: 20000, dist: "broad" },
      { id: "50k-broad", count: 50000, dist: "broad" }
    ]) {
      await page.evaluate((s) => window.P2Lab.prepareScene({ count: s.count, distribution: s.dist }), sc);
      for (const strat of ["A", "B", "C", "D"]) {
        const fp = await page.evaluate((s) => window.P2Lab.measureFirstPaint(s), strat);
        report.firstPaint.push({
          scene: sc.id,
          strategy: strat,
          jsSubmitMs: +fp.jsSubmitMs.toFixed(1),
          overviewBuildMs: fp.stats.overviewBuildMs ? +fp.stats.overviewBuildMs.toFixed(1) : 0,
          overviewMB: fp.stats.overviewBytes ? +(fp.stats.overviewBytes / 1048576).toFixed(2) : 0,
          firstRafWaitMs: +fp.firstRafWaitMs.toFixed(1),
          secondRafWaitMs: +fp.secondRafWaitMs.toFixed(1),
          pixelReadbackMs: +fp.pixelReadbackMs.toFixed(1),
          totalToSecondRafMs: +fp.totalToSecondRafMs.toFixed(1)
        });
      }
    }
    console.log("=== FIRST PAINT (honest cold start incl. D overview) ===");
    for (const r of report.firstPaint) console.log(" ", JSON.stringify(r));

    // === 2. Equal-work fixed 40-frame sequence (20k broad pan-zoom) ===
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 20000, distribution: "broad" }));
    const fixedViewports = Array.from({ length: 40 }, (_, i) => {
      const p = i / 39, phase = p * Math.PI * 2;
      return { cx: Math.sin(phase) * 1478 * 0.85, cy: Math.sin(phase * 0.75 + 0.3) * 773.75 * 0.55, zoom: Math.pow(2, Math.sin(phase * 0.6) * 0.8) };
    });
    for (const strat of ["A", "B", "C", "D"]) {
      const res = await page.evaluate(({ s, vps }) => window.P2Lab.runFixedSequence({ strategy: s, viewports: vps, gestureActive: true }), { s: strat, vps: fixedViewports });
      const fs_ = res.frameSummary;
      report.fixedSequence.push({
        strategy: strat,
        frames: fs_.frameCount,
        p50: +fs_.frameSummary.p50.toFixed(1),
        p95: +fs_.frameSummary.p95.toFixed(1),
        maxMs: +fs_.maxNonBackgroundMs.toFixed(1),
        drawP95: +fs_.drawSummary.p95.toFixed(2),
        longFrames: fs_.longFrames,
        totalVectorStrokes: res.strategyStats.totalVectorStrokesDrawn,
        cacheMB: +((res.strategyStats.cacheBytesEstimate || 0) / 1048576).toFixed(2),
        visibleEnd: res.visibleEnd
      });
    }
    console.log("=== FIXED 40-FRAME SEQUENCE (20k broad pan-zoom) ===");
    for (const r of report.fixedSequence) console.log(" ", JSON.stringify(r));

    // === 3. Core matrix (3 repeats, rotated order, fixed trailing postRestoreFrames) ===
    const matrixSpecs = [
      { id: "write-dense-5000", count: 5000, dist: "dense", scenario: "write-sustained", strategies: ["A", "B", "C", "D"], repeats: 3 },
      { id: "write-after-dense-5000", count: 5000, dist: "dense", scenario: "write-after-viewport", strategies: ["B", "C", "D"], repeats: 3 },
      { id: "rapid-reversal-broad-20000", count: 20000, dist: "broad", scenario: "rapid-reversal", strategies: ["A", "B", "C", "D"], repeats: 3 },
      { id: "panzoom-broad-20000", count: 20000, dist: "broad", scenario: "pan-zoom", strategies: ["A", "B", "C", "D"], repeats: 3 },
      { id: "zoom-dense-20000", count: 20000, dist: "dense", scenario: "zoom", strategies: ["B", "C", "D"], repeats: 3 },
      { id: "pan-broad-50000", count: 50000, dist: "broad", scenario: "pan-horizontal", strategies: ["B", "C", "D"], repeats: 3 },
      { id: "pan-broad-100000", count: 100000, dist: "broad", scenario: "pan-horizontal", strategies: ["B", "C", "D"], repeats: 2 }
    ];

    for (const spec of matrixSpecs) {
      await page.evaluate((s) => window.P2Lab.prepareScene({ count: s.count, distribution: s.dist }), spec);
      const runs = [];
      for (let rep = 0; rep < spec.repeats; rep++) {
        const order = spec.strategies.slice(rep % spec.strategies.length).concat(spec.strategies.slice(0, rep % spec.strategies.length));
        for (const strat of order) {
          const res = await page.evaluate(({ scenario, strategy }) => window.P2Lab.runScenario({ scenario, strategy, warmupFrames: 2 }), { scenario: spec.scenario, strategy: strat });
          const fs_ = res.frameSummary;
          const postMax = res.postRestoreFrames.length ? Math.max(...res.postRestoreFrames.map((f) => f.dt)) : 0;
          const postTotalMs = res.postRestoreFrames.reduce((s, f) => s + f.dt, 0);
          runs.push({
            strategy: strat,
            rep,
            p50: +fs_.frameSummary.p50.toFixed(1),
            p95: +fs_.frameSummary.p95.toFixed(1),
            maxMs: +fs_.maxNonBackgroundMs.toFixed(1),
            drawP95: +fs_.drawSummary.p95.toFixed(2),
            longFrames: fs_.longFrames,
            longRatio: +(fs_.longFrameRatio * 100).toFixed(1),
            maxConsecLong: fs_.maxConsecutiveLongFrames,
            visibleEnd: res.visible.end,
            postRestoreMaxMs: +postMax.toFixed(1),
            postRestoreTotalMs: +postTotalMs.toFixed(1),
            postRestoreFrameCount: res.postRestoreFrames.length,
            convergeFrames: res.progressiveConvergeFrames,
            cacheMB: +((res.strategyStats.cacheBytesEstimate || 0) / 1048576).toFixed(2),
            overviewMB: +((res.strategyStats.overviewBytes || 0) / 1048576).toFixed(2),
            overviewBuildMs: +(res.strategyStats.overviewBuildMs || 0).toFixed(1)
          });
        }
      }
      const agg = {};
      for (const strat of spec.strategies) {
        const sr = runs.filter((r) => r.strategy === strat);
        agg[strat] = {
          p50: median(sr.map((r) => r.p50)),
          p95: median(sr.map((r) => r.p95)),
          maxMs: median(sr.map((r) => r.maxMs)),
          drawP95: median(sr.map((r) => r.drawP95)),
          longFrames: median(sr.map((r) => r.longFrames)),
          longRatioPct: median(sr.map((r) => r.longRatio)),
          maxConsecLong: median(sr.map((r) => r.maxConsecLong)),
          visibleEnd: sr[0].visibleEnd,
          allVisibleEndSame: sr.every((r) => r.visibleEnd === sr[0].visibleEnd),
          postRestoreMaxMs: median(sr.map((r) => r.postRestoreMaxMs)),
          postRestoreTotalMs: median(sr.map((r) => r.postRestoreTotalMs)),
          convergeFrames: median(sr.map((r) => r.convergeFrames)),
          cacheMB: median(sr.map((r) => r.cacheMB)),
          overviewMB: median(sr.map((r) => r.overviewMB)),
          overviewBuildMs: median(sr.map((r) => r.overviewBuildMs))
        };
      }
      report.matrix.push({ id: spec.id, repeats: spec.repeats, agg, runs });
      console.log(`=== MATRIX ${spec.id} ===`);
      for (const strat of spec.strategies) {
        const a = agg[strat];
        console.log(`  ${strat}: p50=${a.p50} p95=${a.p95} max=${a.maxMs} long=${a.longFrames}(${a.longRatioPct}%) postMax=${a.postRestoreMaxMs} postTot=${a.postRestoreTotalMs}ms conv=${a.convergeFrames}f cache=${a.cacheMB}MB(ov=${a.overviewMB}MB) visEnd=${a.visibleEnd}`);
      }
    }

    // === 4. 2-Minute (120s) Sustained Endurance + Active LRU Eviction (20k broad, D, 32MB cap) ===
    console.log("=== STARTING 120s ENDURANCE + EVICTION TEST (20k broad, D, 32MB cap) ===");
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 20000, distribution: "broad" }));
    report.endurance2Min = await page.evaluate(async () => {
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { FrameRecorder } = await import("/src/p2/stats.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      const built = buildScene({ count: 20000, distribution: "broad", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene = { strokes: built.strokes, grid: new SpatialGrid(built.strokes, P2.gridCellSize) };

      const capBytes = 32 * 1024 * 1024;
      const strat = new ProgressiveTileCacheStrategy({ canvas, ctx, scene, width: w, height: h, dpr, maxBytes: capBytes });
      strat.render(snapViewport(makeViewport(0, 0, 1), w, h, dpr), null, [], false);

      const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
      const recorder = new FrameRecorder({ refreshMs: 1000 / 60, longFrameFactor: 1.5 });
      const firstNow = await nextFrame();
      recorder.begin(firstNow, document.visibilityState);
      let now = firstNow;
      const totalDurationMs = 120000;
      const snapshots = [];
      let nextSnapMs = 20000;
      let prevGesture = false;

      while (true) {
        const elapsed = now - firstNow;
        const cycleMs = 8000;
        const local = elapsed % cycleMs;
        let vp, gesture;
        if (local < 3200) {
          const p = local / 3200;
          vp = makeViewport(Math.sin(p * Math.PI * 2) * w * 1.15, Math.cos(p * Math.PI * 2) * h * 0.75, 1);
          gesture = true;
        } else if (local < 6400) {
          const p = (local - 3200) / 3200;
          vp = makeViewport(Math.sin(p * Math.PI * 2) * w * 0.7, Math.sin(p * Math.PI * 3) * h * 0.5, Math.pow(2, Math.sin(p * Math.PI * 2) * 0.85));
          gesture = true;
        } else {
          // Vary settled zoom across cycles to trigger multi-level tile churn & LRU evictions
          const cycleIdx = Math.floor(elapsed / cycleMs);
          const settleZoom = [1, 1.35, 0.8, 1.6][cycleIdx % 4];
          vp = makeViewport(((cycleIdx % 3) - 1) * 600, 0, settleZoom);
          gesture = false;
        }
        vp = snapViewport(vp, w, h, dpr);
        if (prevGesture && !gesture) strat.finishInteraction(vp, []);
        const t0 = performance.now();
        strat.render(vp, null, [], gesture);
        const drawMs = performance.now() - t0;
        recorder.noteFrame(now, { drawMs });
        prevGesture = gesture;

        if (elapsed >= nextSnapMs) {
          const s = strat.getStats();
          snapshots.push({
            sec: Math.round(elapsed / 1000),
            frames: recorder.frames.length,
            cacheMB: +(s.cacheBytesEstimate / 1048576).toFixed(2),
            overCap: s.cacheOverCap,
            tiles: s.tileCount,
            evictions: s.evictions,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(2) : null
          });
          nextSnapMs += 20000;
        }
        if (elapsed >= totalDurationMs) break;
        now = await nextFrame();
      }
      const flushNow = await nextFrame();
      recorder.noteFrame(flushNow, { isFlush: true });
      recorder.finish(flushNow);
      const summary = recorder.summary();
      const finalStats = strat.getStats();
      strat.dispose();
      return {
        durationMs: Math.round(summary.durationMs),
        capMB: 32,
        frames: summary.frameCount,
        p50: +summary.frameSummary.p50.toFixed(1),
        p95: +summary.frameSummary.p95.toFixed(1),
        p99: +summary.frameSummary.p99.toFixed(1),
        maxMs: +summary.maxNonBackgroundMs.toFixed(1),
        longFrames: summary.longFrames,
        longRatioPct: +(summary.longFrameRatio * 100).toFixed(2),
        totalEvictions: finalStats.evictions,
        tilesCreated: finalStats.tilesCreated,
        finalCacheMB: +(finalStats.cacheBytesEstimate / 1048576).toFixed(2),
        neverOverCap: snapshots.every((x) => !x.overCap) && !finalStats.cacheOverCap,
        snapshots
      };
    });
    console.log("=== 120s ENDURANCE RESULT ===", JSON.stringify(report.endurance2Min));

    fs.writeFileSync(path.join(OUT_RESULTS, "p22-perf-results.json"), JSON.stringify(report, null, 2));
    console.log("Saved P2.2 perf results to experiments/results/p22/p22-perf-results.json");
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
