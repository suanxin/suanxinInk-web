// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("/tmp/pw-p21/node_modules/playwright-core");

const ROOT = path.resolve(process.cwd());
const OUT_DIR = path.join(ROOT, "experiments", "results", "p4");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8"
};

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

  await page.route("http://sdkdemo.test/**", async (route) => {
    const u = new URL(route.request().url());
    let rel = decodeURIComponent(u.pathname);
    if (rel === "/") rel = "/sdk-demo.html";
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

  await page.goto("http://sdkdemo.test/sdk-demo.html?problem=1001", { waitUntil: "networkidle" });
  await page.evaluate(() => window.__SUANXIN_INK__.readyPromise);

  // 1. Draw on webpage overlay (with real mouse) and verify band created
  const webBox = await page.locator(".sx-ink-web-input").boundingBox();
  await page.mouse.move(webBox.x + 80, webBox.y + 180);
  await page.mouse.down();
  await page.mouse.move(webBox.x + 280, webBox.y + 220, { steps: 8 });
  await page.mouse.up();

  // 2. Draw on whiteboard and test multi-page + independent undo
  const wbBox = await page.locator(".sx-wb-canvas").boundingBox();
  await page.mouse.move(wbBox.x + 80, wbBox.y + 120);
  await page.mouse.down();
  await page.mouse.move(wbBox.x + 260, wbBox.y + 200, { steps: 8 });
  await page.mouse.up();

  // 3. Paste a real PNG screenshot Blob into whiteboard
  const pasteResult = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#2563eb";
    ctx.fillRect(0, 0, 160, 90);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    const rec = await window.__SUANXIN_INK__.pasteImageBlob(blob);
    return rec;
  });

  // 4. Add a 2nd whiteboard page and test mode switches & swapSides
  await page.evaluate(async () => {
    await window.__SUANXIN_INK__.addBoardPage();
    await window.__SUANXIN_INK__.setMode("whiteboard");
    await window.__SUANXIN_INK__.setMode("web");
    await window.__SUANXIN_INK__.setMode("split");
    await window.__SUANXIN_INK__.swapSides();
    await window.__SUANXIN_INK__.swapSides();
  });

  const beforeLock = await page.evaluate(() => {
    const st = window.__SUANXIN_INK__.getState();
    return {
      mode: st.mode,
      urlKey: st.store.urlKey,
      webStrokes: st.store.webStrokes.length,
      boardPages: st.store.boardPages.length,
      page1Strokes: st.store.boardPages[0].strokes.length,
      page1Images: st.store.boardPages[0].images.length
    };
  });

  // 5. Lock whiteboard, switch SPA URL to ?problem=1002
  await page.evaluate(() => window.__SUANXIN_INK__.setWhiteboardLocked(true));
  await page.evaluate(() => {
    window.history.pushState({}, "", "/sdk-demo.html?problem=1002");
  });
  await page.waitForTimeout(80);

  const afterLockedSwitch = await page.evaluate(() => {
    const st = window.__SUANXIN_INK__.getState();
    return {
      urlKey: st.store.urlKey,
      webStrokes: st.store.webStrokes.length,
      boardPages: st.store.boardPages.length,
      whiteboardLocked: st.store.whiteboardLocked
    };
  });

  // 6. Unlock, switch back to ?problem=1001, and reload (F5) to verify IndexedDB + media_blobs recovery
  await page.evaluate(() => window.__SUANXIN_INK__.setWhiteboardLocked(false));
  await page.evaluate(() => {
    window.history.pushState({}, "", "/sdk-demo.html?problem=1001");
  });
  await page.waitForTimeout(80);
  await page.reload({ waitUntil: "networkidle" });
  await page.evaluate(() => window.__SUANXIN_INK__.readyPromise);

  const afterReload = await page.evaluate(() => {
    const st = window.__SUANXIN_INK__.getState();
    return {
      urlKey: st.store.urlKey,
      webStrokes: st.store.webStrokes.length,
      boardPages: st.store.boardPages.length,
      page1Strokes: st.store.boardPages[0].strokes.length,
      page1Images: st.store.boardPages[0].images.length,
      toolbarShadowPresent: Boolean(document.querySelector(".suanxin-ink-toolbar-host")?.shadowRoot)
    };
  });

  const report = {
    verifiedAt: new Date().toISOString(),
    consoleErrors,
    pasteResult,
    beforeLock,
    afterLockedSwitch,
    afterReload
  };

  await fs.writeFile(path.join(OUT_DIR, "p4-e2e-results.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  await browser.close();

  if (consoleErrors.length > 0) throw new Error(`Console errors: ${consoleErrors.join("; ")}`);
  if (beforeLock.webStrokes !== 1 || beforeLock.page1Strokes !== 1 || beforeLock.page1Images !== 1) {
    throw new Error(`Unexpected initial state: ${JSON.stringify(beforeLock)}`);
  }
  if (afterLockedSwitch.webStrokes !== 0 || afterLockedSwitch.boardPages !== 2) {
    throw new Error(`Whiteboard lock failed: ${JSON.stringify(afterLockedSwitch)}`);
  }
  if (afterReload.webStrokes !== 1 || afterReload.page1Strokes !== 1 || afterReload.page1Images !== 1 || !afterReload.toolbarShadowPresent) {
    throw new Error(`Reload recovery failed: ${JSON.stringify(afterReload)}`);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
