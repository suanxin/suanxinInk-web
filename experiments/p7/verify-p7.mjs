// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire("/tmp/pw-p21/package.json");
const { chromium } = require("playwright-core");

const rootDir = process.cwd();
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function findChromiumExecutable() {
  for (const p of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const browser = await chromium.launch({
  executablePath: findChromiumExecutable(),
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"]
});

try {
  // 1) Verify P7 on sdk-demo.html (shapes, algorithm primitives, paper templates, timer, backup, PNG)
  const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
  const consoleErrors = [];
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
  });

  await page.route("http://suanxin.test/**", (route) => {
    const reqUrl = new URL(route.request().url());
    const rel = reqUrl.pathname === "/" ? "/sdk-demo.html" : reqUrl.pathname;
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    const ext = path.extname(full);
    return route.fulfill({
      status: 200,
      contentType: MIME[ext] || "application/octet-stream",
      body: fs.readFileSync(full)
    });
  });

  await page.goto("http://suanxin.test/sdk-demo.html", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(300);

  // Wait for SDK ready and switch to split mode so whiteboard is visible
  await page.evaluate(async () => {
    await window.__SUANXIN_INK__.readyPromise;
    window.__SUANXIN_INK__.setMode("split");
  });
  await page.waitForTimeout(200);

  // Insert algorithm primitives, switch paper template, and open classroom timer
  const p7Res = await page.evaluate(async () => {
    const sdk = window.__SUANXIN_INK__;
    const wb = sdk.whiteboard;

    wb.insertAlgorithmPrimitive("array");
    wb.insertAlgorithmPrimitive("matrix");
    wb.insertAlgorithmPrimitive("graph-node");

    wb.setPaperTemplate("grid");
    sdk.store.commitBoardChange((p) => { p.paperTemplate = "chalkboard"; });
    wb.setPaperTemplate("chalkboard");

    sdk.timer.setVisible(true);
    sdk.timer.setDuration(180);
    sdk.timer.start();

    const shapesAfterInsert = sdk.store.getActiveBoardPage().shapes.length;
    const timerVisible = sdk.timer.visible;
    const timerDisplay = sdk.timer.timeEl?.textContent || "";

    return {
      shapesAfterInsert,
      timerVisible,
      timerDisplay,
      paperTemplate: sdk.store.getActiveBoardPage().paperTemplate
    };
  });

  // Drag-create a Rough rect on the whiteboard canvas
  const boardBox = await page.evaluate(() => {
    const rect = window.__SUANXIN_INK__.whiteboard.containerEl.getBoundingClientRect();
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
  });

  await page.evaluate(() => {
    window.__SUANXIN_INK__.setTool("rect");
  });
  await page.mouse.move(boardBox.x + 80, boardBox.y + 80);
  await page.mouse.down();
  await page.mouse.move(boardBox.x + 220, boardBox.y + 180, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(100);

  // Drag-create a Rough arrow with Shift constraint
  await page.evaluate(() => {
    window.__SUANXIN_INK__.setTool("arrow");
  });
  await page.keyboard.down("Shift");
  await page.mouse.move(boardBox.x + 90, boardBox.y + 230);
  await page.mouse.down();
  await page.mouse.move(boardBox.x + 250, boardBox.y + 245, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(100);

  const afterDragAndBackup = await page.evaluate(async () => {
    const sdk = window.__SUANXIN_INK__;
    const pageData = sdk.store.getActiveBoardPage();
    const types = pageData.shapes.map((s) => s.type);

    const { exportWhiteboardPageToPngBlob, exportStorageToBackupJson } = await import("/src/sdk/backup.js");
    const pngBlob = await exportWhiteboardPageToPngBlob(pageData, sdk.whiteboard.bitmapCache);
    await sdk.store.persist();
    const backup = await exportStorageToBackupJson(sdk.store.storage);
    const savedPage = Object.values(backup.pages)[0];
    const savedShapesCount = savedPage?.boardPages?.[0]?.shapes?.length || 0;
    const savedTemplate = savedPage?.boardPages?.[0]?.paperTemplate || "";

    // Delete currently selected shape
    sdk.setTool("browse");
    const deleted = sdk.whiteboard.deleteSelectedItem();
    const shapesAfterDelete = sdk.store.getActiveBoardPage().shapes.length;

    // Undo should restore it
    sdk.store.undoBoard();
    await sdk.whiteboard.loadPageData(sdk.store.getActiveBoardPage());
    const shapesAfterUndo = sdk.store.getActiveBoardPage().shapes.length;

    return {
      types,
      pngBytes: pngBlob.size,
      savedShapesCount,
      savedTemplate,
      deleted,
      shapesAfterDelete,
      shapesAfterUndo
    };
  });

  // 2) Verify Custom Web Component <infinite-scroller> (Gemini-style SPA) wheel + 1:1 follow
  const customPage = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  customPage.on("pageerror", (err) => consoleErrors.push(`customPage pageerror: ${err.message}`));
  customPage.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`customPage console.error: ${msg.text()}`);
  });

  const geminiLikeHtml = `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <link rel="icon" href="data:," />
  <style>
    html, body { margin:0; padding:0; width:100%; height:100%; overflow:hidden; }
    .app-shell { display:flex; width:100%; height:100vh; }
    .sidebar { width:260px; background:#f1f5f9; height:100%; }
    infinite-scroller { display:block; flex:1; height:100%; overflow-y:auto; background:#fff; }
    .chat-body { height:3200px; padding:32px; font-family:sans-serif; }
  </style>
</head>
<body>
  <div class="app-shell">
    <aside class="sidebar">Sidebar</aside>
    <infinite-scroller id="gemini-scroller">
      <div class="chat-body">
        <h1>Custom Web Component Scroller (Gemini-style)</h1>
        <p>Scrollable chat content...</p>
      </div>
    </infinite-scroller>
  </div>
  <script type="module">
    import { initExtensionContentScript } from "/extension/content-main.js";
    window.__EXT_CTRL__ = initExtensionContentScript(null);
  </script>
</body>
</html>`;

  await customPage.route("http://gemini-mock.test/**", (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === "/" || reqUrl.pathname === "/app") {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: geminiLikeHtml });
    }
    const full = path.join(rootDir, reqUrl.pathname);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    const ext = path.extname(full);
    return route.fulfill({
      status: 200,
      contentType: MIME[ext] || "application/octet-stream",
      body: fs.readFileSync(full)
    });
  });

  await customPage.goto("http://gemini-mock.test/app", { waitUntil: "domcontentloaded" });
  await customPage.waitForTimeout(250);

  // Enable annotation mode on the custom Web Component scroller
  await customPage.evaluate(() => {
    window.__EXT_CTRL__.applyState({ annotateEnabled: true, tool: "pen", penColor: "#dc2626", penWidth: 4 });
  });
  await customPage.waitForTimeout(100);

  // Draw a stroke in the chat area while annotateEnabled is ON
  await customPage.mouse.move(620, 220);
  await customPage.mouse.down();
  await customPage.mouse.move(780, 280, { steps: 6 });
  await customPage.mouse.up();
  await customPage.waitForTimeout(100);

  // Wheel scroll while annotateEnabled is STILL ON
  await customPage.mouse.move(680, 360);
  await customPage.mouse.wheel(0, 350);
  await customPage.waitForTimeout(200);

  const customScrollRes = await customPage.evaluate(() => {
    const scroller = document.getElementById("gemini-scroller");
    const overlay = scroller.querySelector(".p3-band-overlay");
    return {
      mountTag: overlay?.parentElement?.tagName || "NONE",
      scrollTopAfter: Math.round(scroller.scrollTop),
      overlayTopAfter: overlay ? Math.round(overlay.getBoundingClientRect().top) : null,
      strokesCount: window.__EXT_CTRL__.getLayer().strokes.length
    };
  });

  const summary = {
    p7Res,
    afterDragAndBackup,
    customScrollRes,
    consoleErrors
  };
  console.log(JSON.stringify(summary, null, 2));

  if (consoleErrors.length > 0) throw new Error("Console errors detected");
  if (p7Res.shapesAfterInsert !== 3) throw new Error("Expected 3 algorithm primitives");
  if (!p7Res.timerVisible) throw new Error("Timer should be visible");
  if (afterDragAndBackup.types.length !== 5) throw new Error("Expected 5 shapes total");
  if (afterDragAndBackup.pngBytes < 1000) throw new Error("PNG export too small");
  if (afterDragAndBackup.savedShapesCount !== 5 || afterDragAndBackup.savedTemplate !== "chalkboard") {
    throw new Error("Backup did not preserve shapes or paperTemplate");
  }
  if (!afterDragAndBackup.deleted || afterDragAndBackup.shapesAfterDelete !== 4 || afterDragAndBackup.shapesAfterUndo !== 5) {
    throw new Error("Delete / Undo shape cycle failed");
  }
  if (customScrollRes.mountTag !== "INFINITE-SCROLLER") {
    throw new Error(`Expected mount on INFINITE-SCROLLER, got ${customScrollRes.mountTag}`);
  }
  if (customScrollRes.scrollTopAfter < 300 || customScrollRes.overlayTopAfter > -300) {
    throw new Error(`Custom element scroll/follow failed: ${JSON.stringify(customScrollRes)}`);
  }
} finally {
  await browser.close();
}
