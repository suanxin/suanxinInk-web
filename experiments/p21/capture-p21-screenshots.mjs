import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "/tmp/pw-p21/node_modules/playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = path.join(ROOT, "experiments/artifacts/p21");
fs.mkdirSync(OUT_DIR, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

function saveDataUrl(dataUrl, outPath) {
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
  fs.writeFileSync(outPath, Buffer.from(base64, "base64"));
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

    // 1. Cross-zoom 1x -> 2x -> write -> 1x verification screenshots (A ref, C fixed, D fixed)
    const crossPngs = await page.evaluate(async () => {
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { TileCacheStrategy } = await import("/src/p2/strategies/tile-cache.js");
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      const built = buildScene({ count: 1000, distribution: "dense", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene = { strokes: built.strokes, grid: new SpatialGrid(built.strokes, P2.gridCellSize) };
      const v1 = snapViewport(makeViewport(0, 0, 1), w, h, dpr);
      const v2 = snapViewport(makeViewport(0, 0, 2), w, h, dpr);
      const stroke = {
        id: 9999,
        color: "#e11d48",
        outline: new Float32Array([-120, -35, 120, -35, 120, 35, -120, 35]),
        bounds: { left: -120, top: -35, right: 120, bottom: 35 }
      };
      const dyn = [stroke];
      const out = {};
      for (const [name, Cls] of [["A", FullRedrawStrategy], ["C", TileCacheStrategy], ["D", ProgressiveTileCacheStrategy]]) {
        const s = new Cls({ canvas, ctx, scene, width: w, height: h, dpr });
        s.render(v1, null, [], false);
        s.render(v2, null, [], false);
        if (s.flushPending) s.flushPending(v2, []);
        s.addDynamicStroke(stroke, v2);
        s.render(v2, null, dyn, false);
        s.render(v1, null, dyn, false);
        if (s.flushPending) s.flushPending(v1, dyn);
        out[name] = canvas.toDataURL("image/png");
        s.dispose();
      }
      return out;
    });
    saveDataUrl(crossPngs.A, path.join(OUT_DIR, "cross-zoom-1x-A-ref.png"));
    saveDataUrl(crossPngs.C, path.join(OUT_DIR, "cross-zoom-1x-C-fixed.png"));
    saveDataUrl(crossPngs.D, path.join(OUT_DIR, "cross-zoom-1x-D-fixed.png"));

    // 2. 5000 dense zoom 1.5x settled screenshots (A ref vs D settled)
    await page.evaluate(() => window.P2Lab.prepareScene({ count: 5000, distribution: "dense" }));
    const densePngs = await page.evaluate(async () => {
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;
      const built = buildScene({ count: 5000, distribution: "dense", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene = { strokes: built.strokes, grid: new SpatialGrid(built.strokes, P2.gridCellSize) };
      const v1 = snapViewport(makeViewport(0, 0, 1), w, h, dpr);
      const v15 = snapViewport(makeViewport(0, 0, 1.5), w, h, dpr);
      const out = {};
      const a = new FullRedrawStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      a.render(v15, null, [], false);
      out.A = canvas.toDataURL("image/png");
      a.dispose();

      const d = new ProgressiveTileCacheStrategy({ canvas, ctx, scene, width: w, height: h, dpr });
      d.render(v1, null, [], false);
      d.render(v15, null, [], true);
      d.finishInteraction(v15, []);
      d.flushPending(v15, []);
      out.D = canvas.toDataURL("image/png");
      d.dispose();
      return out;
    });
    saveDataUrl(densePngs.A, path.join(OUT_DIR, "dense-5000-zoom15-A-ref.png"));
    saveDataUrl(densePngs.D, path.join(OUT_DIR, "dense-5000-zoom15-D-settled.png"));
    console.log("Captured 5 P2.1 verification PNGs in experiments/artifacts/p21/");
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
