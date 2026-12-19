// SPDX-License-Identifier: Apache-2.0
// P2.2 Independent Frame-by-Frame Visual Completeness & Quality Verification
// Completely separated from performance timing so pixel readbacks never pollute frame timings.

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

    const qa = await page.evaluate(async () => {
      const { FullRedrawStrategy } = await import("/src/p2/strategies/full-redraw.js");
      const { ScreenBitmapStrategy } = await import("/src/p2/strategies/screen-bitmap.js");
      const { TileCacheStrategy } = await import("/src/p2/strategies/tile-cache.js");
      const { ProgressiveTileCacheStrategy } = await import("/src/p2/strategies/progressive-tile-cache.js");
      const { buildScene, SpatialGrid } = await import("/src/p2/scene.js");
      const { P2 } = await import("/src/p2/config.js");
      const { makeViewport, snapViewport } = await import("/src/p2/viewport.js");

      const canvas = document.getElementById("p2-canvas");
      const ctx = canvas.getContext("2d", { alpha: false });
      const w = 1478, h = 773.75, dpr = 1;

      // Determine exact paper RGB rendered by fillPaper
      ctx.fillStyle = P2.paperColor;
      ctx.fillRect(0, 0, 2, 2);
      const paperPx = ctx.getImageData(0, 0, 1, 1).data;
      const PR = paperPx[0], PG = paperPx[1], PB = paperPx[2];

      function analyzeFrame(refPx, candPx, widthPx, heightPx) {
        let darkInRef = 0;
        let missingExactPaper = 0;
        let missingNearPaper = 0;
        let sumAbsDiff = 0;
        let changedOver8 = 0;
        const n = refPx.length / 4;

        // 8x4 coarse grid to detect regional blank holes
        const cols = 8, rows = 4;
        const blockRefDark = new Int32Array(cols * rows);
        const blockCandNonPaper = new Int32Array(cols * rows);

        for (let y = 0; y < heightPx; y++) {
          const by = Math.min(rows - 1, Math.floor((y * rows) / heightPx));
          for (let x = 0; x < widthPx; x++) {
            const idx = (y * widthPx + x) * 4;
            const rr = refPx[idx], rg = refPx[idx + 1], rb = refPx[idx + 2];
            const cr = candPx[idx], cg = candPx[idx + 1], cb = candPx[idx + 2];

            const diff = Math.max(Math.abs(rr - cr), Math.abs(rg - cg), Math.abs(rb - cb));
            sumAbsDiff += diff;
            if (diff > 8) changedOver8++;

            const bx = Math.min(cols - 1, Math.floor((x * cols) / widthPx));
            const bIdx = by * cols + bx;

            if (rr < 100) {
              darkInRef++;
              blockRefDark[bIdx]++;
              if (cr === PR && cg === PG && cb === PB) missingExactPaper++;
              if (Math.abs(cr - PR) <= 4 && Math.abs(cg - PG) <= 4 && Math.abs(cb - PB) <= 4) missingNearPaper++;
            }
            // Any visible ink pixel in candidate (even downsampled/antialiased gray) differs from paper by > 6
            if (Math.abs(cr - PR) > 6 || Math.abs(cg - PG) > 6 || Math.abs(cb - PB) > 6) {
              blockCandNonPaper[bIdx]++;
            }
          }
        }

        let blankBlocks = 0;
        let activeBlocks = 0;
        for (let b = 0; b < cols * rows; b++) {
          if (blockRefDark[b] >= 150) {
            activeBlocks++;
            if (blockCandNonPaper[b] < blockRefDark[b] * 0.15) blankBlocks++;
          }
        }

        return {
          darkInRef,
          missingExactPaperPct: darkInRef ? +(missingExactPaper / darkInRef * 100).toFixed(2) : 0,
          missingNearPaperPct: darkInRef ? +(missingNearPaper / darkInRef * 100).toFixed(2) : 0,
          blankBlocks,
          activeBlocks,
          changedOver8Pct: +(changedOver8 / n * 100).toFixed(2),
          meanAbsDiff: +(sumAbsDiff / n).toFixed(3)
        };
      }

      function buildTrajectory(kind, steps = 40) {
        const list = [];
        for (let i = 0; i <= steps; i++) {
          const progress = i / steps;
          const phase = progress * Math.PI * 2;
          let vp;
          if (kind === "pan-zoom") {
            vp = makeViewport(
              Math.sin(phase) * w * 0.85,
              Math.sin(phase * 0.75 + 0.3) * h * 0.55,
              Math.pow(2, Math.sin(phase * 0.6) * 0.8)
            );
          } else if (kind === "rapid-reversal") {
            const rev = Math.sin(phase * 3) * (1 - 0.3 * Math.cos(phase * 5));
            const revY = Math.cos(phase * 2.5) * Math.sin(phase * 4) * 0.6;
            const z = Math.pow(2, Math.sin(phase * 3.5) * 0.7);
            vp = makeViewport(rev * w * 0.75, revY * h * 0.6, z);
          }
          list.push(snapViewport(vp, w, h, dpr));
        }
        return list;
      }

      const built20k = buildScene({ count: 20000, distribution: "broad", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene20k = { strokes: built20k.strokes, grid: new SpatialGrid(built20k.strokes, P2.gridCellSize) };
      const vInit = snapViewport(makeViewport(0, 0, 1), w, h, dpr);

      const screenshots = {};
      const results = { paperRGB: [PR, PG, PB], trajectories: {}, writeAfterZoom: null, jumpEvict: null, resizeDpr: null };

      // === A. pan-zoom and rapid-reversal full frame-by-frame QA (B, C, D vs A) ===
      for (const trajName of ["pan-zoom", "rapid-reversal"]) {
        const vps = buildTrajectory(trajName, 40);
        // Render A references first
        const refA = new FullRedrawStrategy({ canvas, ctx, scene: scene20k, width: w, height: h, dpr });
        const refFrames = [];
        for (let i = 0; i < vps.length; i++) {
          refA.render(vps[i], null, [], true);
          refFrames.push(ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice());
        }
        refA.dispose();

        const stratReports = {};
        let worstD = { frameIdx: -1, missingPct: -1, pngD: null, pngA: null };

        for (const [name, Cls] of [["B", ScreenBitmapStrategy], ["C", TileCacheStrategy], ["D", ProgressiveTileCacheStrategy]]) {
          const s = new Cls({ canvas, ctx, scene: scene20k, width: w, height: h, dpr });
          s.render(vInit, null, [], false);
          const gestureFrames = [];
          for (let i = 0; i < vps.length; i++) {
            s.render(vps[i], null, [], true);
            const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const m = analyzeFrame(refFrames[i], px, canvas.width, canvas.height);
            gestureFrames.push({ i, zoom: +vps[i].zoom.toFixed(2), ...m });
            if (name === "D" && m.missingExactPaperPct > worstD.missingPct) {
              worstD = { frameIdx: i, missingPct: m.missingExactPaperPct, pngD: canvas.toDataURL("image/png"), pngA: null };
            }
          }
          // Capture A screenshot for D's worst frame
          if (name === "D" && worstD.frameIdx >= 0) {
            const tmpA = new FullRedrawStrategy({ canvas, ctx, scene: scene20k, width: w, height: h, dpr });
            tmpA.render(vps[worstD.frameIdx], null, [], true);
            worstD.pngA = canvas.toDataURL("image/png");
            tmpA.dispose();
            screenshots[`${trajName}-worst-f${worstD.frameIdx}-A`] = worstD.pngA;
            screenshots[`${trajName}-worst-f${worstD.frameIdx}-D`] = worstD.pngD;
          }

          // Settle + progressive recovery frames
          const lastVp = vps[vps.length - 1];
          const lastRef = refFrames[refFrames.length - 1];
          s.finishInteraction(lastVp, []);
          const settleFrames = [];
          for (let r = 1; r <= 20; r++) {
            s.render(lastVp, null, [], false);
            const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const m = analyzeFrame(lastRef, px, canvas.width, canvas.height);
            const pending = Boolean(s.hasPendingWork && s.hasPendingWork());
            settleFrames.push({ r, pending, ...m });
            if (!pending) break;
          }

          stratReports[name] = {
            gestureMaxMissingExactPct: Math.max(...gestureFrames.map((f) => f.missingExactPaperPct)),
            gestureAvgMissingExactPct: +(gestureFrames.reduce((a, f) => a + f.missingExactPaperPct, 0) / gestureFrames.length).toFixed(2),
            gestureMaxBlankBlocks: Math.max(...gestureFrames.map((f) => f.blankBlocks)),
            gestureAvgMeanDiff: +(gestureFrames.reduce((a, f) => a + f.meanAbsDiff, 0) / gestureFrames.length).toFixed(2),
            settleFramesCount: settleFrames.length,
            settleMaxMissingExactPct: Math.max(...settleFrames.map((f) => f.missingExactPaperPct)),
            settleMaxBlankBlocks: Math.max(...settleFrames.map((f) => f.blankBlocks)),
            finalChangedOver8Pct: settleFrames[settleFrames.length - 1].changedOver8Pct,
            finalMissingExactPct: settleFrames[settleFrames.length - 1].missingExactPaperPct,
            keyFrames: gestureFrames.filter((f) => [0, 4, 8, 10, 22, 30, 35, 40].includes(f.i)),
            settleFrames: settleFrames.slice(0, 6).concat(settleFrames.length > 6 ? [settleFrames[settleFrames.length - 1]] : [])
          };
          s.dispose();
        }
        results.trajectories[trajName] = { worstDFrameIdx: worstD.frameIdx, strategies: stratReports };
      }

      // === B. Zoom end -> immediate writing (5000 dense) ===
      const built5k = buildScene({ count: 5000, distribution: "dense", seed: P2.sceneSeed, width: w, height: h, strokeWidth: P2.strokeWidth, colors: P2.colors });
      const scene5k = { strokes: built5k.strokes, grid: new SpatialGrid(built5k.strokes, P2.gridCellSize) };
      const v15 = snapViewport(makeViewport(0, 0, 1.5), w, h, dpr);
      const dummyActive = { color: "#e11d48", width: 3, outline: [{x:-50,y:-10},{x:50,y:-10},{x:50,y:10},{x:-50,y:10}], smoothed: [] };
      const refA5 = new FullRedrawStrategy({ canvas, ctx, scene: scene5k, width: w, height: h, dpr });
      refA5.render(v15, dummyActive, [], false);
      const refWritePx = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
      refA5.render(v15, null, [], false);
      const refAfterWritePx = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
      refA5.dispose();

      const dWrite = new ProgressiveTileCacheStrategy({ canvas, ctx, scene: scene5k, width: w, height: h, dpr });
      dWrite.render(vInit, null, [], false);
      dWrite.render(v15, null, [], true);
      dWrite.finishInteraction(v15, []);
      // Render 3 frames while actively writing (restore paused)
      dWrite.render(v15, dummyActive, [], false);
      const whileWritingMetrics = analyzeFrame(refWritePx, ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      // Pen up -> converge to HD
      let penUpFrames = 0;
      while (dWrite.hasPendingWork() && penUpFrames < 25) {
        dWrite.render(v15, null, [], false);
        penUpFrames++;
      }
      dWrite.render(v15, null, [], false);
      const afterConvergeMetrics = analyzeFrame(refAfterWritePx, ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      dWrite.dispose();
      results.writeAfterZoom = { whileWritingMetrics, penUpConvergeFrames: penUpFrames, afterConvergeMetrics };

      // === C. Large jump + forced eviction (16MB cap on 20k broad) ===
      const dEvict = new ProgressiveTileCacheStrategy({ canvas, ctx, scene: scene20k, width: w, height: h, dpr, maxBytes: 16 * 1024 * 1024 });
      const jumpVps = [
        snapViewport(makeViewport(-1200, -500, 1), w, h, dpr),
        snapViewport(makeViewport(1200, -500, 1), w, h, dpr),
        snapViewport(makeViewport(1200, 500, 1), w, h, dpr),
        snapViewport(makeViewport(-1200, 500, 1), w, h, dpr),
        snapViewport(makeViewport(0, 0, 1.5), w, h, dpr),
        snapViewport(makeViewport(-1200, -500, 1), w, h, dpr) // revisit evicted origin!
      ];
      const jumpChecks = [];
      const refAj = new FullRedrawStrategy({ canvas, ctx, scene: scene20k, width: w, height: h, dpr });
      for (let j = 0; j < jumpVps.length; j++) {
        refAj.render(jumpVps[j], null, [], false);
        const rPx = ctx.getImageData(0, 0, canvas.width, canvas.height).data.slice();
        // First frame immediately after jump (before progressive HD finishes!)
        dEvict.render(jumpVps[j], null, [], false);
        const firstFrameM = analyzeFrame(rPx, ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        dEvict.flushPending(jumpVps[j], []);
        const settledM = analyzeFrame(rPx, ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        jumpChecks.push({
          step: j,
          evictionsSoFar: dEvict.evictions,
          cacheMB: +(dEvict.totalBytes / 1048576).toFixed(2),
          firstFrameMissingPct: firstFrameM.missingExactPaperPct,
          firstFrameBlankBlocks: firstFrameM.blankBlocks,
          settledChangedPct: settledM.changedOver8Pct
        });
      }
      results.jumpEvict = {
        totalEvictions: dEvict.evictions,
        overviewMB: +(dEvict.overview.bytes / 1048576).toFixed(2),
        neverOverCap: dEvict.totalBytes <= 16 * 1024 * 1024,
        steps: jumpChecks
      };
      dEvict.dispose();
      refAj.dispose();

      return { results, screenshots };
    });

    for (const [k, url] of Object.entries(qa.screenshots)) {
      savePng(url, path.join(OUT_ARTIFACTS, `${k}.png`));
    }
    fs.writeFileSync(path.join(OUT_RESULTS, "p22-visual-qa.json"), JSON.stringify(qa.results, null, 2));

    console.log("=== P2.2 VISUAL QA SUMMARY ===");
    for (const [tName, tData] of Object.entries(qa.results.trajectories)) {
      console.log(`\n[${tName}] (worst D frame = ${tData.worstDFrameIdx})`);
      for (const [sName, s] of Object.entries(tData.strategies)) {
        console.log(`  ${sName}: gestureMaxMissing=${s.gestureMaxMissingExactPct}% avgMissing=${s.gestureAvgMissingExactPct}% maxBlankBlocks=${s.gestureMaxBlankBlocks} avgDiff=${s.gestureAvgMeanDiff} | settleMaxMissing=${s.settleMaxMissingExactPct}% settleBlankBlocks=${s.settleMaxBlankBlocks} finalDiff>8=${s.finalChangedOver8Pct}% (${s.settleFramesCount}f)`);
      }
    }
    console.log("\n[writeAfterZoom]", JSON.stringify(qa.results.writeAfterZoom));
    console.log("\n[jumpEvict]", JSON.stringify(qa.results.jumpEvict));
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
