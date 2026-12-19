import { fileURLToPath } from "node:url";
// Full P2.1 real-Chromium verification & benchmark suite
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/pw-p21/node_modules/playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = path.join(ROOT, "experiments/results/p21");
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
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
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        return route.fulfill({ status: 404, body: "Not found" });
      }
      route.fulfill({ status: 200, contentType: MIME[path.extname(fp)] || "application/octet-stream", body: fs.readFileSync(fp) });
    });
    await page.goto("http://p2lab.test/p2.html", { waitUntil: "load" });
    await page.evaluate(() => window.P2Lab.init({ width: 1478, height: 773.75, dpr: 1 }));
    const env = await page.evaluate(() => window.P2Lab.getEnvironment());
    const refresh = await page.evaluate(() => window.P2Lab.calibrateRefresh(45));
    console.log("=== ENV ===", JSON.stringify({ hw: env.hardwareConcurrency, webgl: env.webgl?.unmaskedRenderer, refreshHz: +refresh.estimatedHz.toFixed(2) }));

    const report = { env, refresh, pixelTests: {}, firstPaint: [], fixedSequence: [], matrix: [], evictionTest: null, longRunTest: null, workerProbe: null };

    // === 1. REAL BROWSER PIXEL CONSISTENCY TESTS ===
    report.pixelTests = await page.evaluate(async () => {
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { ScreenBitmapStrategy } = await import("/src/p2/strategies/screen-bitmap.js");
      const { TileCacheStrategy } = await import("/src/p2/strategies/tile-cache.js");
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { SpatialGrid } = await import("/src/p2/scene.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      const scene = { strokes: [], grid: new SpatialGrid([], 256) };

      function countDark(px) {
        let c = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] < 100 && px[i+1] < 100 && px[i+2] < 100) c++;
        return c;
      }
      function diffStats(a, b, threshold = 8) {
        let changed = 0, max = 0, sum = 0;
        const n = a.length / 4;
        for (let i = 0; i < a.length; i += 4) {
          const d = Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2]));
          sum += d;
          if (d > max) max = d;
          if (d > threshold) changed++;
        }
        return { changedPixels: changed, changedPct: +(changed / n * 100).toFixed(4), meanDiff: +(sum / n).toFixed(4), maxDiff: max };
      }

      const v1 = snapViewport(makeViewport(0, 0, 1), w, h, dpr);
      const v2 = snapViewport(makeViewport(0, 0, 2), w, h, dpr);
      const stroke = {
        id: 999,
        color: "#000000",
        outline: new Float32Array([-80, -30, 80, -30, 80, 30, -80, 30]),
        bounds: { left: -80, top: -30, right: 80, bottom: 30 }
      };
      const dynamicStrokes = [stroke];

      // Reference A at 1x
      const refA = new FullRedrawStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      refA.render(v1, null, dynamicStrokes, false);
      const pxRef1x = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
      const darkRef1x = countDark(pxRef1x);
      refA.dispose();

      // Test 1x -> 2x -> write -> 1x on B, C, D
      const crossZoom = {};
      for (const [name, Cls] of [["B", ScreenBitmapStrategy], ["C", TileCacheStrategy], ["D", ProgressiveTileCacheStrategy]]) {
        const s = new Cls({ canvas, ctx, scene, width: w, height: h, dpr });
        s.render(v1, null, [], false);
        s.render(v2, null, [], false);
        if (s.flushPending) s.flushPending(v2, []);
        s.addDynamicStroke(stroke, v2);
        s.render(v2, null, dynamicStrokes, false);
        s.render(v1, null, dynamicStrokes, false);
        if (s.flushPending) s.flushPending(v1, dynamicStrokes);
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
        crossZoom[name] = { darkAt1x: countDark(px), darkRef1x, diffVsA: diffStats(pxRef1x, px, 20) };
        s.dispose();
      }

      // Test DPR change (1 -> 2 -> 1) + resize consistency
      const resizeDpr = {};
      for (const [name, Cls] of [["B", ScreenBitmapStrategy], ["C", TileCacheStrategy], ["D", ProgressiveTileCacheStrategy]]) {
        const s = new Cls({ canvas, ctx, scene, width: w, height: h, dpr: 1 });
        s.render(v1, null, dynamicStrokes, false);
        // Simulate resize to 800x500 DPR 2
        canvas.width = 1600; canvas.height = 1000;
        s.resize(800, 500, 2);
        const vr = snapViewport(makeViewport(0, 0, 1), 800, 500, 2);
        s.render(vr, null, dynamicStrokes, false);
        if (s.flushPending) s.flushPending(vr, dynamicStrokes);
        const pxCand = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();

        const a2 = new FullRedrawStrategy({ canvas, ctx, scene, width: 800, height: 500, dpr: 2 });
        a2.render(vr, null, dynamicStrokes, false);
        const pxRef2 = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
        a2.dispose();
        resizeDpr[name] = { diffVsA_at_800x500_dpr2: diffStats(pxRef2, pxCand, 8), darkCand: countDark(pxCand), darkRef: countDark(pxRef2) };
        s.dispose();
        // Restore canvas size
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }

      return { crossZoom, resizeDpr };
    });
    console.log("=== PIXEL TESTS ===", JSON.stringify(report.pixelTests));

    // === 2. MEASURE FIRST PAINT (separated JS submit / rAF / readback flush) ===
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 5000, distribution: "dense" }));
    for (const strat of ["A", "B", "C", "D"]) {
      const fp = await page.evaluate((s) => window.P2Lab.measureFirstPaint(s), strat);
      report.firstPaint.push({
        strategy: fp.strategy,
        jsSubmitMs: +fp.jsSubmitMs.toFixed(2),
        firstRafWaitMs: +fp.firstRafWaitMs.toFixed(2),
        secondRafWaitMs: +fp.secondRafWaitMs.toFixed(2),
        pixelReadbackMs: +fp.pixelReadbackMs.toFixed(2),
        totalToSecondRafMs: +fp.totalToSecondRafMs.toFixed(2),
        inkPixels: fp.inkPixels
      });
    }
    console.log("=== FIRST PAINT (5k dense) ===", JSON.stringify(report.firstPaint));

    // === 3. EQUAL-WORK FIXED VIEWPORT SEQUENCE (40 pan-zoom viewports on 20k broad) ===
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 20000, distribution: "broad" }));
    const fixedViewports = Array.from({ length: 40 }, (_, i) => {
      const p = i / 39;
      const phase = p * Math.PI * 2;
      return {
        cx: Math.sin(phase) * 1478 * 0.85,
        cy: Math.sin(phase * 0.75 + 0.3) * 773.75 * 0.55,
        zoom: Math.pow(2, Math.sin(phase * 0.6) * 0.8)
      };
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
        avgVectorStrokes: fs_.vectorStrokeSummary?.mean ? +fs_.vectorStrokeSummary.mean.toFixed(0) : 0,
        avgReuseRatio: fs_.reuseRatioSummary?.mean ? +fs_.reuseRatioSummary.mean.toFixed(3) : 0,
        visibleEnd: res.visibleEnd,
        totalVectorStrokes: res.strategyStats.totalVectorStrokesDrawn,
        cacheBytesMB: +((res.strategyStats.cacheBytesEstimate || 0) / (1024 * 1024)).toFixed(2)
      });
    }
    console.log("=== FIXED SEQUENCE (20k broad pan-zoom, 40 steps) ===");
    for (const r of report.fixedSequence) console.log(" ", JSON.stringify(r));

    // === 4. KEY SCENARIOS MATRIX (3 repeats each, rotated strategy order) ===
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
            restoreJsMs: res.restoreEvents.length ? +res.restoreEvents[0].ms.toFixed(2) : 0,
            postRestoreMaxMs: +postMax.toFixed(1),
            convergeFrames: res.progressiveConvergeFrames,
            convergeMs: +res.progressiveConvergeMs.toFixed(1),
            avgVectorStrokes: fs_.vectorStrokeSummary?.mean ? +fs_.vectorStrokeSummary.mean.toFixed(0) : 0,
            avgReuseRatio: fs_.reuseRatioSummary?.mean ? +fs_.reuseRatioSummary.mean.toFixed(3) : 0,
            cacheMB: +((res.strategyStats.cacheBytesEstimate || 0) / (1024 * 1024)).toFixed(2),
            evictions: res.strategyStats.evictions || 0,
            pyramidFallbacks: res.strategyStats.pyramidFallbacks || 0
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
          restoreJsMs: median(sr.map((r) => r.restoreJsMs)),
          postRestoreMaxMs: median(sr.map((r) => r.postRestoreMaxMs)),
          convergeFrames: median(sr.map((r) => r.convergeFrames)),
          avgVectorStrokes: median(sr.map((r) => r.avgVectorStrokes)),
          avgReuseRatio: median(sr.map((r) => r.avgReuseRatio)),
          cacheMB: median(sr.map((r) => r.cacheMB))
        };
      }
      report.matrix.push({ id: spec.id, repeats: spec.repeats, agg, runs });
      console.log(`=== MATRIX ${spec.id} (med of ${spec.repeats}) ===`);
      for (const strat of spec.strategies) {
        const a = agg[strat];
        console.log(`  ${strat}: p50=${a.p50} p95=${a.p95} max=${a.maxMs} drawP95=${a.drawP95} long=${a.longFrames}(${a.longRatioPct}%) postMax=${a.postRestoreMaxMs} conv=${a.convergeFrames}f vec=${a.avgVectorStrokes} reuse=${a.avgReuseRatio} visEnd=${a.visibleEnd} cache=${a.cacheMB}MB`);
      }
    }

    // === 5. FORCED LRU EVICTION + REVISIT TEST (16MB cap on 50k broad) ===
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 50000, distribution: "broad" }));
    report.evictionTest = await page.evaluate(async () => {
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");
      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      // Access scene indirectly via runFixedSequence? Better: construct via P2Lab.prepareScene not exposed, so build same seed scene
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const built = buildScene({ count: 50000, distribution: "broad", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene = { strokes: built.strokes, grid: new SpatialGrid(built.strokes, P2.gridCellSize) };

      const capBytes = 16 * 1024 * 1024;
      const d = new ProgressiveTileCacheStrategy({ canvas, ctx, scene, width: w, height: h, dpr, maxBytes: capBytes, tileBudgetIdle: 8 });
      const visits = [];
      for (let i = 0; i < 8; i++) {
        const vp = snapViewport(makeViewport(i * 900 - 2700, (i % 2) * 500 - 250, 1), w, h, dpr);
        d.render(vp, null, [], false);
        d.flushPending(vp, []);
        visits.push({ step: i, cx: vp.cx, bytesMB: +(d.totalBytes / 1048576).toFixed(2), tiles: d.getStats().tileCount, evictions: d.evictions, created: d.tilesCreated });
      }
      // Revisit step 0 (was evicted!) and compare pixels vs A
      const vp0 = snapViewport(makeViewport(-2700, -250, 1), w, h, dpr);
      const createdBeforeRevisit = d.tilesCreated;
      d.render(vp0, null, [], false);
      d.flushPending(vp0, []);
      const pxD = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
      const a = new FullRedrawStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      a.render(vp0, null, [], false);
      const pxA = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
      let changed = 0;
      for (let i = 0; i < pxA.length; i += 4) {
        if (Math.max(Math.abs(pxA[i]-pxD[i]), Math.abs(pxA[i+1]-pxD[i+1]), Math.abs(pxA[i+2]-pxD[i+2])) > 8) changed++;
      }
      const res = {
        capMB: 16,
        maxObservedMB: Math.max(...visits.map((v) => v.bytesMB)),
        neverOverCap: visits.every((v) => v.bytesMB <= 16.01) && d.totalBytes <= capBytes,
        totalEvictions: d.evictions,
        reloadedTilesOnRevisit: d.tilesCreated - createdBeforeRevisit,
        revisitDiffPctVsA: +(changed / (pxA.length / 4) * 100).toFixed(4),
        visits
      };
      d.dispose(); a.dispose();
      return res;
    });
    console.log("=== EVICTION TEST ===", JSON.stringify({ capMB: report.evictionTest.capMB, maxObservedMB: report.evictionTest.maxObservedMB, neverOverCap: report.evictionTest.neverOverCap, totalEvictions: report.evictionTest.totalEvictions, reloadedTilesOnRevisit: report.evictionTest.reloadedTilesOnRevisit, revisitDiffPctVsA: report.evictionTest.revisitDiffPctVsA }));

    // === 6. SUSTAINED MULTI-CYCLE MEMORY & STABILITY RUN (32s long-run on 20k broad) ===
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 20000, distribution: "broad" }));
    const longRes = await page.evaluate(async () => {
      return window.P2Lab.runScenario({ scenario: "long-run", strategy: "D", durationMs: 24000, warmupFrames: 2 });
    });
    report.longRunTest = {
      strategy: "D",
      durationMs: +longRes.durationMs.toFixed(0),
      frames: longRes.frameSummary.frameCount,
      p50: +longRes.frameSummary.frameSummary.p50.toFixed(1),
      p95: +longRes.frameSummary.frameSummary.p95.toFixed(1),
      maxMs: +longRes.frameSummary.maxNonBackgroundMs.toFixed(1),
      longFrames: longRes.frameSummary.longFrames,
      longRatioPct: +(longRes.frameSummary.longFrameRatio * 100).toFixed(1),
      cacheMB: +((longRes.strategyStats.cacheBytesEstimate || 0) / 1048576).toFixed(2),
      cacheOverCap: longRes.strategyStats.cacheOverCap,
      evictions: longRes.strategyStats.evictions,
      heapBeforeMB: longRes.memoryBefore ? +(longRes.memoryBefore.usedJSHeapSize / 1048576).toFixed(2) : null,
      heapAfterMB: longRes.memoryAfter ? +(longRes.memoryAfter.usedJSHeapSize / 1048576).toFixed(2) : null
    };
    console.log("=== LONG RUN (24s, 20k broad, D) ===", JSON.stringify(report.longRunTest));

    // === 7. WORKER + OFFSCREENCANVAS MICRO-BENCHMARK ===
    report.workerProbe = await page.evaluate(async () => {
      if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
        return { supported: false };
      }
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const { drawFlatStroke, fillPaper } = await import("/src/p2/draw.js");
      const w = 512, h = 512;
      const built = buildScene({ count: 2000, distribution: "dense", seed: P2.sceneSeed, width: 1478, height: 773.75, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const grid = new SpatialGrid(built.strokes, P2.gridCellSize);
      const ids = grid.query({ left: -256, top: -256, right: 256, bottom: 256 });
      const subset = ids.map((id) => ({ color: built.strokes[id].color, outline: built.strokes[id].outline }));

      // Main-thread baseline (JS record + readback flush)
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      const m0 = performance.now();
      for (const s of subset) drawFlatStroke(ctx, s);
      const mainJsMs = performance.now() - m0;
      ctx.getImageData(0, 0, 1, 1);
      const mainTotalMs = performance.now() - m0;

      // Worker + OffscreenCanvas (clone outline data -> render -> transferToImageBitmap -> drawImage)
      const workerCode = `
        self.onmessage = (e) => {
          const { w, h, strokes } = e.data;
          const t0 = performance.now();
          const c = new OffscreenCanvas(w, h);
          const ctx = c.getContext("2d");
          ctx.translate(w/2, h/2);
          for (let i = 0; i < strokes.length; i++) {
            const s = strokes[i];
            const o = s.outline;
            const n = o.length / 2;
            if (n < 3) continue;
            ctx.fillStyle = s.color;
            ctx.beginPath();
            ctx.moveTo((o[0]+o[2])*0.5, (o[1]+o[3])*0.5);
            for (let j = 1; j < n; j++) {
              const x = o[j*2], y = o[j*2+1];
              const k = (j+1)%n;
              ctx.quadraticCurveTo(x, y, (x+o[k*2])*0.5, (y+o[k*2+1])*0.5);
            }
            ctx.quadraticCurveTo(o[0], o[1], (o[0]+o[2])*0.5, (o[1]+o[3])*0.5);
            ctx.closePath();
            ctx.fill();
          }
          const workerJsMs = performance.now() - t0;
          const bitmap = c.transferToImageBitmap();
          self.postMessage({ workerJsMs, bitmap }, [bitmap]);
        };
      `;
      const blob = new Blob([workerCode], { type: "text/javascript" });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      const w0 = performance.now();
      const wRes = await new Promise((resolve) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.postMessage({ w, h, strokes: subset });
      });
      const workerRoundTripMs = performance.now() - w0;
      const b0 = performance.now();
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(wRes.bitmap, 0, 0);
      ctx.getImageData(0, 0, 1, 1);
      const blitFlushMs = performance.now() - b0;
      wRes.bitmap.close();
      worker.terminate();
      URL.revokeObjectURL(url);

      return {
        supported: true,
        strokesInTile: subset.length,
        mainJsMs: +mainJsMs.toFixed(2),
        mainTotalWithFlushMs: +mainTotalMs.toFixed(2),
        workerJsMs: +wRes.workerJsMs.toFixed(2),
        workerRoundTripMs: +workerRoundTripMs.toFixed(2),
        mainBlitFlushMs: +blitFlushMs.toFixed(2),
        workerTotalWallMs: +(workerRoundTripMs + blitFlushMs).toFixed(2)
      };
    });
    console.log("=== WORKER PROBE ===", JSON.stringify(report.workerProbe));

    fs.writeFileSync(path.join(OUT_DIR, "p21-suite-results.json"), JSON.stringify(report, null, 2));
    console.log("Saved full results to experiments/results/p21/p21-suite-results.json");
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
