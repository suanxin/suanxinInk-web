import { fileURLToPath } from "node:url";
// Diagnostic script for P2.1: per-frame vector redraw count, area, double-draw, phase breakdown
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/pw-p21/node_modules/playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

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
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 20000, distribution: "broad" }));

    const diag = await page.evaluate(async () => {
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const { makeViewport, snapViewport, visibleWorldRect, mapViewportRect, intersectRect, subtractRect, screenRectToWorldRect } = await import("/src/p2/viewport.js");
      const { drawFlatStroke, fillPaper } = await import("/src/p2/draw.js");
      const { fullScreenRect } = await import("/src/p2/strategies/common.js");

      const w = 1478, h = 773.75, dpr = 1;
      const built = buildScene({ count: 20000, distribution: "broad", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const grid = new SpatialGrid(built.strokes, P2.gridCellSize);
      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const full = fullScreenRect(w, h);
      const fullArea = w * h;

      // Simulate 40 fixed frames of pan-zoom (elapsed 0..4000ms)
      const initialVp = snapViewport(makeViewport(0, 0, 1), w, h, dpr);
      const rows = [];
      for (let i = 0; i < 40; i++) {
        const p = i / 39;
        const phase = p * Math.PI * 2;
        const vp = snapViewport(makeViewport(
          Math.sin(phase) * w * 0.85,
          Math.sin(phase * 0.75 + 0.3) * h * 0.55,
          Math.pow(2, Math.sin(phase * 0.6) * 0.8)
        ), w, h, dpr);

        const mapped = mapViewportRect(initialVp, vp, w, h);
        const covered = intersectRect(mapped, full);
        const strips = covered ? subtractRect(full, mapped) : [full];
        const visIds = grid.query(visibleWorldRect(vp, w, h));
        let stripStrokes = 0;
        let stripArea = 0;
        for (const s of strips) {
          stripArea += Math.max(0, s.right - s.left) * Math.max(0, s.bottom - s.top);
          stripStrokes += grid.query(screenRectToWorldRect(s, vp, w, h)).length;
        }
        const coveredArea = covered ? (covered.right - covered.left) * (covered.bottom - covered.top) : 0;
        rows.push({
          i, p: +p.toFixed(2), zoom: +vp.zoom.toFixed(2),
          visA: visIds.length,
          stripStrokesBC: stripStrokes,
          stripAreaPct: +(stripArea / fullArea * 100).toFixed(1),
          cacheReusePct: +(coveredArea / fullArea * 100).toFixed(1),
          stripsCount: strips.length
        });
      }

      // Phase breakdown for ONE frame of 5000 dense strokes: query vs JS record vs 1x1 readback flush
      const dense = buildScene({ count: 5000, distribution: "dense", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const denseGrid = new SpatialGrid(dense.strokes, P2.gridCellSize);
      const t0 = performance.now();
      const ids = denseGrid.query(visibleWorldRect(initialVp, w, h));
      const queryMs = performance.now() - t0;

      fillPaper(ctx, canvas);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, w / 2, h / 2);
      const t1 = performance.now();
      for (let i = 0; i < ids.length; i++) drawFlatStroke(ctx, dense.strokes[ids[i]]);
      const jsRecordMs = performance.now() - t1;
      ctx.restore();

      const t2 = performance.now();
      ctx.getImageData(0, 0, 1, 1);
      const rasterFlushMs = performance.now() - t2;

      return {
        avgVisA: +(rows.reduce((s, r) => s + r.visA, 0) / rows.length).toFixed(0),
        avgStripStrokesBC: +(rows.reduce((s, r) => s + r.stripStrokesBC, 0) / rows.length).toFixed(0),
        avgStripAreaPct: +(rows.reduce((s, r) => s + r.stripAreaPct, 0) / rows.length).toFixed(1),
        avgCacheReusePct: +(rows.reduce((s, r) => s + r.cacheReusePct, 0) / rows.length).toFixed(1),
        maxStripStrokesBC: Math.max(...rows.map((r) => r.stripStrokesBC)),
        zeroReuseFrames: rows.filter((r) => r.cacheReusePct === 0).length,
        totalFrames: rows.length,
        dense5kBreakdown: {
          visibleStrokes: ids.length,
          queryMs: +queryMs.toFixed(3),
          jsRecordMs: +jsRecordMs.toFixed(3),
          rasterFlushMs: +rasterFlushMs.toFixed(3),
          ratioFlushToJS: +(rasterFlushMs / Math.max(0.01, jsRecordMs)).toFixed(2)
        },
        sampleFrames: rows.filter((_, i) => i % 5 === 0)
      };
    });

    console.log("DIAG:", JSON.stringify(diag, null, 2));
    fs.writeFileSync(path.join(ROOT, "experiments/results/p21/p21-diagnosis.json"), JSON.stringify(diag, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
