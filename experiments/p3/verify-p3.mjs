// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("/tmp/pw-p21/node_modules/playwright-core");

const ROOT = path.resolve(process.cwd());
const OUT_DIR = path.join(ROOT, "experiments", "results", "p3");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8"
};

async function setupRoute(page) {
  await page.route("http://p3lab.test/**", async (route) => {
    const u = new URL(route.request().url());
    let rel = decodeURIComponent(u.pathname);
    if (rel === "/") rel = "/p3.html";
    const filePath = path.join(ROOT, rel.replace(/^\/+/, ""));
    try {
      const body = await fs.readFile(filePath);
      await route.fulfill({
        status: 200,
        contentType: MIME[path.extname(filePath)] || "application/octet-stream",
        body
      });
    } catch {
      await route.fulfill({ status: 404, body: "Not found" });
    }
  });
}

async function run() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
  });

  await setupRoute(page);
  await page.goto("http://p3lab.test/p3.html", { waitUntil: "networkidle" });

  // --- EXP 1: Input diagnostics ---
  const exp1Box = await page.locator("#exp1-canvas").boundingBox();
  await page.mouse.move(exp1Box.x + 80, exp1Box.y + 80);
  await page.mouse.down();
  await page.mouse.move(exp1Box.x + 260, exp1Box.y + 140, { steps: 10 });
  await page.mouse.up();
  await page.mouse.wheel(0, 240);
  const exp1State = await page.evaluate(() => window.__P3_LAB__.getActiveHandle().getState());

  // --- EXP 2: Long-page segmented transparent canvas ---
  await page.evaluate(() => window.__P3_LAB__.activateTab("exp2"));
  const exp2Init = await page.evaluate(() => window.__P3_LAB__.getActiveHandle().getStats());
  // Scroll near band 0 / band 1 seam (y=1024) and draw across it
  await page.evaluate(() => {
    document.querySelector("#exp2-scroll").scrollTop = 820;
  });
  await page.waitForTimeout(80);
  const exp2CrossResult = await page.evaluate(() => {
    const content = document.querySelector("#exp2-content");
    const rect = content.getBoundingClientRect();
    const handle = window.__P3_LAB__.getActiveHandle();
    const stroke = {
      id: "e2e_cross_band",
      tool: "pen",
      color: "#dc2626",
      width: 4,
      points: [
        { x: 120, y: 940, pressure: 0.6 },
        { x: 160, y: 1024, pressure: 0.7 },
        { x: 200, y: 1120, pressure: 0.6 }
      ]
    };
    handle.layer.commitStroke(stroke);
    // Scroll rapidly to confirm scrollRedrawCount stays 0
    const sc = document.querySelector("#exp2-scroll");
    sc.scrollTop = 4000;
    sc.scrollTop = 9000;
    sc.scrollTop = 820;

    // Inspect non-transparent pixel count in band 0 and band 1
    const bandPixels = {};
    for (const [idx, band] of handle.layer.bands.entries()) {
      const img = band.ctx.getImageData(0, 0, band.canvas.width, band.canvas.height).data;
      let nonZero = 0;
      for (let i = 3; i < img.length; i += 4) {
        if (img[i] > 0) nonZero++;
      }
      bandPixels[idx] = nonZero;
    }
    return {
      stats: handle.getStats(),
      bandPixels,
      contentTop: rect.top
    };
  });

  // --- EXP 3: Split-screen alignment comparison ---
  await page.evaluate(() => window.__P3_LAB__.activateTab("exp3"));
  await page.click("#exp3-demo-marks");
  await page.click("#exp3-preset-100");
  await page.waitForTimeout(60);
  await page.click("#exp3-preset-50");
  await page.waitForTimeout(60);
  const exp3Locked = await page.evaluate(() => window.__P3_LAB__.getActiveHandle().getMetrics());

  await page.selectOption("#exp3-strategy", "reflow-anchor");
  await page.click("#exp3-clear");
  await page.click("#exp3-preset-100");
  await page.waitForTimeout(60);
  await page.click("#exp3-demo-marks");
  await page.click("#exp3-preset-50");
  await page.waitForTimeout(60);
  const exp3Reflow = await page.evaluate(() => window.__P3_LAB__.getActiveHandle().getMetrics());

  // --- EXP 4: Highlighter uniformity, whole-stroke eraser, SPA URL + IndexedDB reload ---
  await page.goto("http://p3lab.test/p3.html?problem=1001", { waitUntil: "networkidle" });
  await page.evaluate(() => window.__P3_LAB__.getActiveHandle().readyPromise);
  await page.click("#exp4-clear-db");
  await page.waitForTimeout(50);

  // 4a. Test highlighter self-overlap pixel uniformity (cross over same point twice in 1 stroke)
  const hlUniformity = await page.evaluate(() => {
    const handle = window.__P3_LAB__.getActiveHandle();
    const hlStroke = {
      id: "hl_self_cross",
      tool: "highlighter",
      color: "#fde047",
      width: 24,
      alpha: 0.36,
      points: [
        { x: 100, y: 120 },
        { x: 260, y: 120 },
        { x: 260, y: 180 },
        { x: 180, y: 80 },
        { x: 180, y: 200 }
      ]
    };
    handle.webLayer.commitStroke(hlStroke);
    const band0 = handle.webLayer.bands.get(0);
    const dpr = band0.dpr;
    const singlePx = band0.ctx.getImageData(Math.round(120 * dpr), Math.round(120 * dpr), 1, 1).data;
    const crossPx = band0.ctx.getImageData(Math.round(180 * dpr), Math.round(120 * dpr), 1, 1).data;
    return {
      singleRGBA: Array.from(singlePx),
      crossRGBA: Array.from(crossPx),
      identical: singlePx[0] === crossPx[0] && singlePx[1] === crossPx[1] && singlePx[2] === crossPx[2] && singlePx[3] === crossPx[3]
    };
  });

  // 4b. Test whole-stroke eraser + 500-stroke stress erase latency
  const eraserCheck = await page.evaluate(() => {
    const handle = window.__P3_LAB__.getActiveHandle();
    const erasedSingle = handle.webLayer.eraseBySegment(170, 120, 190, 120, 14);
    const afterSingleCount = handle.webLayer.strokes.length;
    const afterSingleBands = handle.webLayer.bands.size;
    return { erasedSingle, afterSingleCount, afterSingleBands };
  });

  await page.click("#exp4-gen-500");
  await page.waitForTimeout(60);
  const stressErase = await page.evaluate(() => {
    const handle = window.__P3_LAB__.getActiveHandle();
    const before = handle.webLayer.strokes.length;
    const t0 = performance.now();
    const erased = handle.webLayer.eraseBySegment(40, 40, 400, 400, 16);
    const dtMs = Number((performance.now() - t0).toFixed(2));
    return { before, erasedCount: erased.length, after: handle.webLayer.strokes.length, dtMs };
  });

  // 4c. Test SPA URL persistence + whiteboard lock + full page reload recovery
  await page.click("#exp4-clear-db");
  await page.waitForTimeout(50);
  await page.evaluate(async () => {
    const handle = window.__P3_LAB__.getActiveHandle();
    const wStroke = { id: "p1001_web", tool: "pen", color: "#dc2626", width: 3, points: [{ x: 60, y: 60 }, { x: 140, y: 60 }] };
    const bStroke = { id: "p1001_board", tool: "pen", color: "#1d4ed8", width: 3, points: [{ x: 50, y: 50 }, { x: 120, y: 90 }] };
    handle.webLayer.commitStroke(wStroke);
    handle.controller.setWebStrokes(handle.webLayer.strokes);
    handle.controller.setWhiteboardStrokes([bStroke]);
    await handle.controller.persistCurrent();
  });

  // Lock whiteboard, switch to problem=1002
  await page.check("#exp4-lock-board");
  await page.click('[data-spa-url="?problem=1002"]');
  await page.waitForTimeout(80);
  const lockedSwitchSnap = await page.evaluate(() => window.__P3_LAB__.getActiveHandle().controller.getSnapshot());

  // Switch back to problem=1001 and reload page (F5) to verify IndexedDB recovery
  await page.uncheck("#exp4-lock-board");
  await page.click('[data-spa-url="?problem=1001"]');
  await page.waitForTimeout(80);
  await page.reload({ waitUntil: "networkidle" });
  await page.evaluate(() => window.__P3_LAB__.getActiveHandle().readyPromise);
  const afterReloadSnap = await page.evaluate(() => ({
    webCount: window.__P3_LAB__.getActiveHandle().webLayer.strokes.length,
    boardCount: window.__P3_LAB__.getActiveHandle().controller.getSnapshot().whiteboardStrokes.length,
    urlKey: window.__P3_LAB__.getActiveHandle().controller.getSnapshot().urlKey
  }));

  const report = {
    verifiedAt: new Date().toISOString(),
    consoleErrors,
    exp1State,
    exp2Init,
    exp2CrossResult,
    exp3Locked,
    exp3Reflow,
    hlUniformity,
    eraserCheck,
    stressErase,
    lockedSwitchCheck: {
      urlKey: lockedSwitchSnap.urlKey,
      webCount: lockedSwitchSnap.webStrokes.length,
      boardCount: lockedSwitchSnap.whiteboardStrokes.length,
      boardIds: lockedSwitchSnap.whiteboardStrokes.map((s) => s.id)
    },
    afterReloadSnap
  };

  await fs.writeFile(path.join(OUT_DIR, "p3-e2e-results.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  await browser.close();

  // Hard assertions
  if (consoleErrors.length > 0) throw new Error(`Console errors: ${consoleErrors.join("; ")}`);
  if (exp2Init.pageHeight < 12000) throw new Error(`Exp2 pageHeight too small: ${exp2Init.pageHeight}`);
  if (exp2Init.activeBands !== 0) throw new Error(`Exp2 should start with 0 lazy bands, got ${exp2Init.activeBands}`);
  if (exp2CrossResult.stats.activeBands !== 2) throw new Error(`Exp2 cross-band should allocate 2 bands, got ${exp2CrossResult.stats.activeBands}`);
  if (exp2CrossResult.stats.scrollRedrawCount !== 0) throw new Error(`Exp2 scrollRedrawCount must be 0`);
  if (!hlUniformity.identical) throw new Error(`Highlighter self-overlap darkened: ${JSON.stringify(hlUniformity)}`);
  if (eraserCheck.afterSingleCount !== 0 || eraserCheck.afterSingleBands !== 0) throw new Error(`Eraser failed to remove stroke & release band`);
  if (lockedSwitchSnap.webStrokes.length !== 0 || lockedSwitchSnap.whiteboardStrokes.length !== 1) throw new Error(`Whiteboard lock failed`);
  if (afterReloadSnap.webCount !== 1 || afterReloadSnap.boardCount !== 1) throw new Error(`IndexedDB reload recovery failed`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
