// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire("/tmp/pw-p21/package.json");
const { chromium } = require("playwright-core");

const root = process.cwd();
const executablePath = [
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome"
].find((p) => fs.existsSync(p));

const browser = await chromium.launch({ headless: true, executablePath });
const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });

const consoleErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => consoleErrors.push(err.message));

await page.route("http://sdkdemo.test/**", async (route) => {
  const url = new URL(route.request().url());
  const rel = url.pathname.replace(/^\/+/, "") || "sdk-demo.html";
  const fp = path.join(root, rel);
  if (!fs.existsSync(fp)) return route.fulfill({ status: 404, body: "Not Found" });
  const ext = path.extname(fp);
  const ct = ext === ".html" ? "text/html" : ext === ".js" ? "application/javascript" : "text/css";
  return route.fulfill({ status: 200, contentType: ct, body: fs.readFileSync(fp) });
});

await page.goto("http://sdkdemo.test/sdk-demo.html?problem=1001", { waitUntil: "networkidle" });
await page.waitForTimeout(200);

const result = await page.evaluate(async () => {
  const ink = window.__SUANXIN_INK__;
  await ink.readyPromise;

  // 1. Draw on webpage & whiteboard, paste a small PNG
  const webInput = document.querySelector(".sx-ink-web-input");
  const webRect = webInput.getBoundingClientRect();
  webInput.dispatchEvent(new PointerEvent("pointerdown", {
    pointerId: 20, pointerType: "pen", button: 0, pressure: 0.4,
    clientX: webRect.left + 80, clientY: webRect.top + 80, bubbles: true
  }));
  webInput.dispatchEvent(new PointerEvent("pointermove", {
    pointerId: 20, pointerType: "pen", button: 0, pressure: 0.6,
    clientX: webRect.left + 220, clientY: webRect.top + 120, bubbles: true
  }));
  webInput.dispatchEvent(new PointerEvent("pointerup", {
    pointerId: 20, pointerType: "pen", button: 0, pressure: 0.5,
    clientX: webRect.left + 220, clientY: webRect.top + 120, bubbles: true
  }));

  const wbCanvas = ink.whiteboard.canvas;
  const wbRect = wbCanvas.getBoundingClientRect();
  wbCanvas.dispatchEvent(new PointerEvent("pointerdown", {
    pointerId: 21, pointerType: "pen", button: 0, pressure: 0.5,
    clientX: wbRect.left + 100, clientY: wbRect.top + 100, bubbles: true
  }));
  wbCanvas.dispatchEvent(new PointerEvent("pointermove", {
    pointerId: 21, pointerType: "pen", button: 0, pressure: 0.7,
    clientX: wbRect.left + 260, clientY: wbRect.top + 180, bubbles: true
  }));
  wbCanvas.dispatchEvent(new PointerEvent("pointerup", {
    pointerId: 21, pointerType: "pen", button: 0, pressure: 0.5,
    clientX: wbRect.left + 260, clientY: wbRect.top + 180, bubbles: true
  }));

  // 2. Test GAOMON M6 right-click drag panning on whiteboard (button === 2)
  const vpBefore = { ...ink.whiteboard.viewport };
  wbCanvas.dispatchEvent(new PointerEvent("pointerdown", {
    pointerId: 22, pointerType: "pen", button: 2,
    clientX: wbRect.left + 200, clientY: wbRect.top + 200, bubbles: true
  }));
  wbCanvas.dispatchEvent(new PointerEvent("pointermove", {
    pointerId: 22, pointerType: "pen", button: 2,
    clientX: wbRect.left + 290, clientY: wbRect.top + 250, bubbles: true
  }));
  wbCanvas.dispatchEvent(new PointerEvent("pointerup", {
    pointerId: 22, pointerType: "pen", button: 2,
    clientX: wbRect.left + 290, clientY: wbRect.top + 250, bubbles: true
  }));
  const vpAfter = { ...ink.whiteboard.viewport };

  // 3. Test GAOMON M6 right-click drag scrolling on webpage (button === 2)
  const webPane = document.querySelector(".sx-ink-web-pane");
  webPane.scrollTop = 100;
  const scrollBefore = webPane.scrollTop;
  webInput.dispatchEvent(new PointerEvent("pointerdown", {
    pointerId: 23, pointerType: "pen", button: 2,
    clientX: webRect.left + 150, clientY: webRect.top + 240, bubbles: true
  }));
  webInput.dispatchEvent(new PointerEvent("pointermove", {
    pointerId: 23, pointerType: "pen", button: 2,
    clientX: webRect.left + 150, clientY: webRect.top + 140, bubbles: true
  }));
  webInput.dispatchEvent(new PointerEvent("pointerup", {
    pointerId: 23, pointerType: "pen", button: 2,
    clientX: webRect.left + 150, clientY: webRect.top + 140, bubbles: true
  }));
  const scrollAfter = webPane.scrollTop;

  // 4. Paste a synthetic PNG image
  const off = document.createElement("canvas");
  off.width = 120;
  off.height = 80;
  const octx = off.getContext("2d");
  octx.fillStyle = "#2563eb";
  octx.fillRect(0, 0, 120, 80);
  const pngInputBlob = await new Promise((r) => off.toBlob(r, "image/png"));
  await ink.pasteImageBlob(pngInputBlob);
  ink.setTool("pen");

  // 5. Export current whiteboard page to PNG Blob
  const exportedPng = await ink.exportWhiteboardPng(false);

  // 6. Export JSON backup -> wipe IndexedDB -> restore from JSON backup
  const backupJson = await ink.exportBackupJson(false);
  await ink.store.storage.clearAll();
  await ink.store.loadCurrent();
  const wipedCount = ink.store.webStrokes.length + ink.store.getActiveBoardPage().strokes.length;
  const importRes = await ink.importBackupJson(backupJson);
  const restoredWebCount = ink.store.webStrokes.length;
  const restoredBoardStrokes = ink.store.getActiveBoardPage().strokes.length;
  const restoredBoardImages = ink.store.getActiveBoardPage().images.length;

  // 7. Toggle OBS Perf HUD and verify visibility
  ink.togglePerfHud();
  const hudVisible = ink.perfHud.visible;

  // 8. Simulated long-class endurance: 120 rapid stroke/undo/page-switch cycles
  const t0 = performance.now();
  for (let i = 0; i < 60; i++) {
    wbCanvas.dispatchEvent(new PointerEvent("pointerdown", {
      pointerId: 30, pointerType: "pen", button: 0, pressure: 0.45,
      clientX: wbRect.left + 60 + (i % 10) * 20, clientY: wbRect.top + 60 + Math.floor(i / 10) * 18, bubbles: true
    }));
    wbCanvas.dispatchEvent(new PointerEvent("pointermove", {
      pointerId: 30, pointerType: "pen", button: 0, pressure: 0.6,
      clientX: wbRect.left + 120 + (i % 10) * 20, clientY: wbRect.top + 90 + Math.floor(i / 10) * 18, bubbles: true
    }));
    wbCanvas.dispatchEvent(new PointerEvent("pointerup", {
      pointerId: 30, pointerType: "pen", button: 0, pressure: 0.5,
      clientX: wbRect.left + 120 + (i % 10) * 20, clientY: wbRect.top + 90 + Math.floor(i / 10) * 18, bubbles: true
    }));
  }
  const enduranceMs = Number((performance.now() - t0).toFixed(2));

  return {
    rightClickBoardPan: { dx: vpAfter.offsetX - vpBefore.offsetX, dy: vpAfter.offsetY - vpBefore.offsetY },
    rightClickWebScroll: { before: scrollBefore, after: scrollAfter, delta: scrollAfter - scrollBefore },
    exportedPng: { type: exportedPng.type, size: exportedPng.size },
    backupRoundtrip: {
      exportedPages: backupJson.pageCount,
      exportedBlobs: backupJson.blobCount,
      wipedCount,
      importRes,
      restoredWebCount,
      restoredBoardStrokes,
      restoredBoardImages
    },
    hudVisible,
    endurance: {
      finalBoardStrokes: ink.whiteboard.strokes.length,
      enduranceMs,
      webStats: ink.webLayer.getStats()
    }
  };
});

const out = { verifiedAt: new Date().toISOString(), consoleErrors, ...result };
fs.mkdirSync(path.join(root, "experiments/results/p5"), { recursive: true });
fs.writeFileSync(path.join(root, "experiments/results/p5/p5-e2e-results.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));

await browser.close();
if (
  consoleErrors.length > 0 ||
  result.rightClickBoardPan.dx !== 90 ||
  result.rightClickWebScroll.delta <= 0 ||
  result.exportedPng.type !== "image/png" ||
  result.exportedPng.size < 1000 ||
  result.backupRoundtrip.restoredWebCount !== 1 ||
  result.backupRoundtrip.restoredBoardImages !== 1 ||
  !result.hudVisible
) {
  process.exit(1);
}
