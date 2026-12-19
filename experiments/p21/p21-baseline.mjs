import { fileURLToPath } from "node:url";
// Pre-optimization baseline + bug repro + CDP trace for P2.1
import http from "node:http";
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
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const filePath = path.join(ROOT, urlPath === "/" ? "index.html" : urlPath);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function run() {
  const { server, port } = await startServer();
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
      const ext = path.extname(fp);
      route.fulfill({ status: 200, contentType: MIME[ext] || "application/octet-stream", body: fs.readFileSync(fp) });
    });
    await page.goto("http://p2lab.test/p2.html", { waitUntil: "load" });
    await page.evaluate(() => window.P2Lab.init({ width: 1478, height: 773.75, dpr: 1 }));
    const env = await page.evaluate(() => window.P2Lab.getEnvironment());
    const refresh = await page.evaluate(() => window.P2Lab.calibrateRefresh(45));
    console.log("ENV:", JSON.stringify({ hw: env.hardwareConcurrency, webgl: env.webgl?.unmaskedRenderer, refresh }));

    // 1. Reproduce C cross-zoom cache invalidation bug in REAL CHROMIUM pixels
    const bugRepro = await page.evaluate(async () => {
      const { TileCacheStrategy } = await import("/src/p2/strategies/tile-cache.js");
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { SpatialGrid } = await import("/src/p2/scene.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      const scene = { strokes: [], grid: new SpatialGrid([], 256) };

      const stratC = new TileCacheStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      const stratA = new FullRedrawStrategy({ canvas, ctx, scene, width: w, height: h, dpr });

      const v1 = snapViewport(makeViewport(0, 0, 1), w, h, dpr);
      const v2 = snapViewport(makeViewport(0, 0, 2), w, h, dpr);

      // Step 1: Build cache at 1x
      stratC.render(v1, null, [], false);
      // Step 2: Zoom to 2x (settled)
      stratC.render(v2, null, [], false);
      // Step 3: Add a big visible dark stroke in center while at 2x
      const stroke = {
        id: 999,
        color: "#000000",
        outline: new Float32Array([
          -100, -40, 100, -40, 100, 40, -100, 40,
          -100, -40, -80, -40, -80, 40, -100, 40
        ]),
        bounds: { left: -100, top: -40, right: 100, bottom: 40 }
      };
      // Simple rectangle polygon for unambiguous black pixels
      stroke.outline = new Float32Array([-80, -30, 80, -30, 80, 30, -80, 30]);
      const dynamicStrokes = [stroke];
      stratC.addDynamicStroke(stroke, v2);
      stratC.render(v2, null, dynamicStrokes, false);
      const px2xC = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();

      // Step 4: Return to 1x (settled)
      stratC.render(v1, null, dynamicStrokes, false);
      const px1xC = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();

      // Reference A at 1x with the stroke
      stratA.render(v1, null, dynamicStrokes, false);
      const px1xA = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();

      function countDark(px) {
        let c = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] < 100 && px[i+1] < 100 && px[i+2] < 100) c++;
        return c;
      }
      function diffCount(a, b) {
        let c = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (Math.abs(a[i]-b[i]) > 20 || Math.abs(a[i+1]-b[i+1]) > 20 || Math.abs(a[i+2]-b[i+2]) > 20) c++;
        }
        return c;
      }

      const result = {
        darkAt2x_C: countDark(px2xC),
        darkAt1x_C: countDark(px1xC),
        darkAt1x_A: countDark(px1xA),
        diffPixels_C_vs_A_at1x: diffCount(px1xC, px1xA)
      };
      stratC.dispose();
      stratA.dispose();
      return result;
    });
    console.log("BUG REPRO (C cross-zoom):", JSON.stringify(bugRepro));

    // 2. Baseline benchmark (pre-opt) on key scenarios (1 quick round for baseline + CDP trace)
    const scenarios = [
      { id: "write-dense-5000", count: 5000, dist: "dense", scenario: "write-sustained" },
      { id: "write-after-dense-5000", count: 5000, dist: "dense", scenario: "write-after-viewport" },
      { id: "panzoom-broad-20000", count: 20000, dist: "broad", scenario: "pan-zoom" },
      { id: "zoom-dense-20000", count: 20000, dist: "dense", scenario: "zoom" }
    ];

    const baseline = { env, refresh, bugRepro, runs: [] };
    for (const sc of scenarios) {
      await page.evaluate((s) => window.P2Lab.prepareScene({ count: s.count, distribution: s.dist }), sc);
      for (const strategy of ["A", "B", "C"]) {
        const res = await page.evaluate(
          ({ scenario, strategy }) => window.P2Lab.runScenario({ scenario, strategy, warmupFrames: 2 }),
          { scenario: sc.scenario, strategy }
        );
        const fs_ = res.frameSummary;
        const row = {
          id: sc.id,
          strategy,
          durationMs: res.durationMs,
          frames: fs_.frameCount,
          p50: fs_.frameSummary.p50,
          p95: fs_.frameSummary.p95,
          maxMs: fs_.maxNonBackgroundMs,
          drawP95: fs_.drawSummary.p95,
          longFrames: fs_.longFrames,
          longRatio: fs_.longFrameRatio,
          visStart: res.visible.start,
          visEnd: res.visible.end,
          restoreEvents: res.restoreEvents,
          postRestoreFrames: res.postRestoreFrames,
          strategyStats: res.strategyStats
        };
        baseline.runs.push(row);
        console.log(`BASE ${sc.id.padEnd(24)} ${strategy} | p50=${row.p50?.toFixed(1)} p95=${row.p95?.toFixed(1)} max=${row.maxMs?.toFixed(1)} drawP95=${row.drawP95?.toFixed(1)} long=${row.longFrames} visEnd=${row.visEnd}`);
      }
    }

    // 3. CDP Trace on panzoom-broad-20000 (C) and zoom-dense-20000 (C)
    const cdp = await context.newCDPSession(page);
    async function captureTrace(sc, strategy, outName) {
      await page.evaluate((s) => window.P2Lab.prepareScene({ count: s.count, distribution: s.dist }), sc);
      const chunks = [];
      cdp.on("Tracing.dataCollected", (e) => chunks.push(...(e.value || [])));
      const done = new Promise((res) => cdp.once("Tracing.tracingComplete", res));
      await cdp.send("Tracing.start", {
        categories: "devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,cc,gpu,skia",
        transferMode: "ReportEvents"
      });
      const res = await page.evaluate(
        ({ scenario, strategy }) => window.P2Lab.runScenario({ scenario, strategy, warmupFrames: 2, durationMs: 2500 }),
        { scenario: sc.scenario, strategy }
      );
      await cdp.send("Tracing.end");
      await done;

      // Summarize top self/total durations by event name
      const byName = new Map();
      for (const ev of chunks) {
        if (ev.ph !== "X" || !ev.dur) continue;
        const ms = ev.dur / 1000;
        const cur = byName.get(ev.name) || { count: 0, totalMs: 0, maxMs: 0 };
        cur.count += 1;
        cur.totalMs += ms;
        if (ms > cur.maxMs) cur.maxMs = ms;
        byName.set(ev.name, cur);
      }
      const top = [...byName.entries()]
        .sort((a, b) => b[1].totalMs - a[1].totalMs)
        .slice(0, 18)
        .map(([name, s]) => ({ name, count: s.count, totalMs: +s.totalMs.toFixed(1), maxMs: +s.maxMs.toFixed(1) }));
      return { outName, eventCount: chunks.length, runP95: res.frameSummary.frameSummary.p95, runMax: res.frameSummary.maxNonBackgroundMs, restoreEvents: res.restoreEvents, postRestoreFrames: res.postRestoreFrames, top };
    }

    const tracePanzoomC = await captureTrace({ count: 20000, dist: "broad", scenario: "pan-zoom" }, "C", "panzoom-20k-C");
    const traceZoomC = await captureTrace({ count: 20000, dist: "dense", scenario: "zoom" }, "C", "zoom-20k-C");
    baseline.traces = [tracePanzoomC, traceZoomC];
    console.log("TRACE panzoom-20k-C top:", JSON.stringify(tracePanzoomC.top.slice(0, 10)));
    console.log("TRACE zoom-20k-C top:", JSON.stringify(traceZoomC.top.slice(0, 10)));

    fs.writeFileSync(path.join(OUT_DIR, "p21-baseline.json"), JSON.stringify(baseline, null, 2));
    console.log("Saved baseline to experiments/results/p21/p21-baseline.json");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
