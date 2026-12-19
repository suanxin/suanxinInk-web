// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire("/tmp/pw-p21/package.json");
const { chromium } = require("playwright-core");

const root = process.cwd();
const extRoot = path.join(root, "extension");
const executablePath = [
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome"
].find((p) => fs.existsSync(p));

const browser = await chromium.launch({ headless: true, executablePath });
const page = await browser.newPage({ viewport: { width: 640, height: 820 } });

const consoleErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => consoleErrors.push(err.message));

await page.route("http://extpanel.test/**", async (route) => {
  const url = new URL(route.request().url());
  const rel = url.pathname.replace(/^\/+/, "") || "sidepanel.html";
  const fp = path.join(extRoot, rel);
  if (rel === "favicon.ico") return route.fulfill({ status: 204, body: "" });
  if (!fs.existsSync(fp)) return route.fulfill({ status: 404, body: "Not Found" });
  const ext = path.extname(fp);
  const ct = ext === ".html" ? "text/html" : ext === ".js" ? "application/javascript" : "text/css";
  return route.fulfill({ status: 200, contentType: ct, body: fs.readFileSync(fp) });
});

// 1. Verify Side Panel infinite whiteboard + crop-to-whiteboard + URL switching
await page.goto("http://extpanel.test/sidepanel.html", { waitUntil: "networkidle" });
await page.waitForTimeout(200);

const panelResult = await page.evaluate(async () => {
  const p = window.__SUANXIN_EXT_PANEL__;
  const canvas = p.whiteboard.canvas;
  const r = canvas.getBoundingClientRect();

  // Draw a smooth pen stroke on Side Panel whiteboard
  canvas.dispatchEvent(new PointerEvent("pointerdown", {
    pointerId: 10, pointerType: "pen", button: 0, pressure: 0.4,
    clientX: r.left + 80, clientY: r.top + 80, bubbles: true
  }));
  canvas.dispatchEvent(new PointerEvent("pointermove", {
    pointerId: 10, pointerType: "pen", button: 0, pressure: 0.65,
    clientX: r.left + 220, clientY: r.top + 160, bubbles: true
  }));
  canvas.dispatchEvent(new PointerEvent("pointerup", {
    pointerId: 10, pointerType: "pen", button: 0, pressure: 0.5,
    clientX: r.left + 220, clientY: r.top + 160, bubbles: true
  }));

  // Simulate captureVisibleTab full screenshot -> region crop into Side Panel whiteboard
  const off = document.createElement("canvas");
  off.width = 1280;
  off.height = 800;
  const ctx = off.getContext("2d");
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, 1280, 800);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(200, 150, 300, 200);
  const dataUrl = off.toDataURL("image/png");

  await p.cropAndPasteCapturedImage(
    dataUrl,
    { x1: 200, y1: 150, x2: 500, y2: 350 },
    { width: 1280, height: 800 }
  );

  // Lock board and switch active tab URL to a different OJ site (Luogu -> Codeforces)
  await p.handleAction("lockBoard");
  const swLocked = await p.store.switchUrl("https://codeforces.com/problemset/problem/1000/A");
  const lockedStrokes = swLocked.snapshot.activeBoardPage.strokes.length;
  const lockedImages = swLocked.snapshot.activeBoardPage.images.length;

  return {
    boardStrokes: p.whiteboard.strokes.length,
    boardImages: p.whiteboard.images.length,
    lockedStrokes,
    lockedImages
  };
});

// 2. Verify Content Script annotation engine on a simulated third-party OJ page
const thirdPartyPage = await browser.newPage({ viewport: { width: 1024, height: 768 } });
thirdPartyPage.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
thirdPartyPage.on("pageerror", (err) => consoleErrors.push(err.message));

await thirdPartyPage.route("http://mockoj.test/**", async (route) => {
  const url = new URL(route.request().url());
  const rel = url.pathname.replace(/^\/+/, "");
  if (rel === "" || rel === "problem/P1001") {
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body style="margin:0;height:2400px;background:#fff;"><h1>P1001 A+B Problem</h1></body></html>`
    });
  }
  const fp = path.join(extRoot, rel);
  if (rel === "favicon.ico") return route.fulfill({ status: 204, body: "" });
  if (!fs.existsSync(fp)) return route.fulfill({ status: 404, body: "Not Found" });
  return route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(fp) });
});

await thirdPartyPage.goto("http://mockoj.test/problem/P1001", { waitUntil: "networkidle" });
const contentResult = await thirdPartyPage.evaluate(async () => {
  const mod = await import("http://mockoj.test/content-main.js");
  const sentMessages = [];
  const mockRuntime = {
    sendMessage(msg, cb) {
      sentMessages.push(msg);
      if (msg.type === "SX_GET_STATE" && cb) cb({ ok: true, state: { annotateEnabled: true, tool: "pen" } });
    },
    onMessage: { addListener() {} }
  };
  const ctrl = mod.initExtensionContentScript(mockRuntime);
  await ctrl.applyState({ annotateEnabled: true, tool: "pen", penColor: "#dc2626", penWidth: 4 });

  const input = document.querySelector(".sx-ext-web-input");
  input.dispatchEvent(new PointerEvent("pointerdown", {
    pointerId: 15, pointerType: "pen", button: 0, pressure: 0.5, clientX: 120, clientY: 120, bubbles: true
  }));
  input.dispatchEvent(new PointerEvent("pointermove", {
    pointerId: 15, pointerType: "pen", button: 0, pressure: 0.6, clientX: 300, clientY: 180, bubbles: true
  }));
  input.dispatchEvent(new PointerEvent("pointerup", {
    pointerId: 15, pointerType: "pen", button: 0, pressure: 0.5, clientX: 300, clientY: 180, bubbles: true
  }));

  const statsAfterDraw = ctrl.getLayer().getStats();
  await ctrl.handleWebCommand("undo");
  const countAfterUndo = ctrl.getLayer().strokes.length;
  await ctrl.handleWebCommand("redo");
  const countAfterRedo = ctrl.getLayer().strokes.length;

  return {
    strokeCountAfterDraw: statsAfterDraw.strokeCount,
    activeBands: statsAfterDraw.activeBands,
    scrollRedrawCount: statsAfterDraw.scrollRedrawCount,
    countAfterUndo,
    countAfterRedo
  };
});

const out = { verifiedAt: new Date().toISOString(), consoleErrors, panelResult, contentResult };
fs.mkdirSync(path.join(root, "experiments/results/p6"), { recursive: true });
fs.writeFileSync(path.join(root, "experiments/results/p6/p6-e2e-results.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));

await browser.close();
if (
  consoleErrors.length > 0 ||
  panelResult.boardStrokes !== 1 ||
  panelResult.boardImages !== 1 ||
  panelResult.lockedImages !== 1 ||
  contentResult.strokeCountAfterDraw !== 1 ||
  contentResult.countAfterUndo !== 0 ||
  contentResult.countAfterRedo !== 1
) {
  process.exit(1);
}
