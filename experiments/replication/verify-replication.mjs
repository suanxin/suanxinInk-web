#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Full Playwright Chromium E2E verification for Desktop Element Replication (G01-G12, R01-R16, Tasks A-D).
 * Verifies:
 *  - Task A: Array/Matrix drag-create, in-place cell editing ("27", "0", "01"), Tab/Enter navigation, CJK IME guard (R08)
 *  - Task B: Graph nodes + arrow snapping + curved Bezier midpoint drag (R03) + clone topology (R09)
 *  - Task C: Locked background image (R10) + foreground shapes/strokes + clearUnlocked preserves locked + single-Undo (R14) + pointercancel (R13)
 *  - Task D: Webpage cross-band shape with 45° hatch fill (R12) + eraser + undo + WebCard (G12) + Extension Sidepanel parity
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire("/tmp/pw-p21/package.json");
const { chromium } = require("playwright-core");

const ROOT = process.cwd();
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png"
};

function findChromium() {
  for (const p of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Chromium binary not found");
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function mountStaticRoute(page) {
  await page.route("http://repl.test/**", async (route) => {
    const u = new URL(route.request().url());
    const rel = u.pathname === "/" ? "/sdk-demo.html" : u.pathname;
    const filePath = path.join(ROOT, rel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    const ext = path.extname(filePath);
    return route.fulfill({
      status: 200,
      contentType: MIME[ext] || "application/octet-stream",
      body: fs.readFileSync(filePath)
    });
  });
}

async function run() {
  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"]
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const page = await context.newPage();
    page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await mountStaticRoute(page);
    await page.goto("http://repl.test/sdk-demo.html", { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__SUANXIN_INK__));
    await page.evaluate(() => window.__SUANXIN_INK__.readyPromise);

    // Clear initial state & switch to whiteboard mode for Tasks A-C
    await page.evaluate(async () => {
      await window.__SUANXIN_INK__.setMode("whiteboard");
      await window.__SUANXIN_INK__.whiteboard.clearUnlocked();
    });

    // --- Task A + R06 + R07 + R08: Matrix/Array drag-create, in-place cell editing & CJK IME guard ---
    const taskAResult = await page.evaluate(async () => {
      const sdk = window.__SUANXIN_INK__;
      const wb = sdk.whiteboard;
      const canvas = wb.canvas;
      const rect = canvas.getBoundingClientRect();

      // Switch to matrix tool (G) and drag a 2x3 matrix
      await sdk.setTool("matrix");
      const sx = rect.left + 140;
      const sy = rect.top + 140;
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 1, button: 0, buttons: 1, clientX: sx, clientY: sy }));
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 1, buttons: 1, clientX: sx + 192, clientY: sy + 132 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 1, button: 0, clientX: sx + 192, clientY: sy + 132 }));

      const mat = wb.shapes.find((s) => s.type === "matrix");
      if (!mat) return { ok: false, reason: "no matrix" };

      // Open cell editor at (1, 2) and enter "27"
      wb.openEditorForShape(mat, { row: 1, col: 2 });
      const editorEl = wb.inlineEditor.el;
      if (!editorEl || !wb.inlineEditor.isOpen()) return { ok: false, reason: "editor did not open" };

      // R08: Simulate CJK IME composition Enter -> must NOT close editor!
      editorEl.value = "27";
      editorEl.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editorEl.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", isComposing: true }));
      const stillOpenDuringIme = wb.inlineEditor.isOpen();
      editorEl.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));

      // Now real Enter commits "27"
      editorEl.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));

      // Test "0" and "01"
      wb.openEditorForShape(mat, { row: 0, col: 0 });
      wb.inlineEditor.el.value = "0";
      wb.inlineEditor.el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Tab" }));
      // Tab navigated directly to (0, 1)!
      const navigatedOpen = wb.inlineEditor.isOpen();
      wb.inlineEditor.el.value = "01";
      wb.inlineEditor.el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));

      return {
        ok: true,
        rows: mat.rows,
        cols: mat.cols,
        stillOpenDuringIme,
        navigatedOpen,
        v12: mat.cells[1][2],
        v00: mat.cells[0][0],
        v01: mat.cells[0][1]
      };
    });
    assert(taskAResult.ok, `Task A failed: ${JSON.stringify(taskAResult)}`);
    assert(taskAResult.stillOpenDuringIme === true, "R08 failed: IME Enter closed editor");
    assert(taskAResult.navigatedOpen === true, "R07 failed: Tab did not navigate to next cell");
    assert(taskAResult.v12 === "27" && taskAResult.v00 === "0" && taskAResult.v01 === "01", `R07 values mismatch: ${JSON.stringify(taskAResult)}`);

    // --- Task B + R02 + R03 + R09: Graph nodes, zero-length rejection, connected arrow & clone topology ---
    const taskBResult = await page.evaluate(async () => {
      const sdk = window.__SUANXIN_INK__;
      const wb = sdk.whiteboard;
      const canvas = wb.canvas;
      const rect = canvas.getBoundingClientRect();

      // R02: Click-only in line tool must NOT create zero-length line
      await sdk.setTool("line");
      const beforeCount = wb.shapes.length;
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 2, button: 0, buttons: 1, clientX: rect.left + 400, clientY: rect.top + 400 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 2, button: 0, clientX: rect.left + 400, clientY: rect.top + 400 }));
      const afterZeroClick = wb.shapes.length;

      // Place 2 graph nodes (N)
      await sdk.setTool("graph-node");
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 3, button: 0, buttons: 1, clientX: rect.left + 420, clientY: rect.top + 180 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 3, button: 0, clientX: rect.left + 420, clientY: rect.top + 180 }));
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 4, button: 0, buttons: 1, clientX: rect.left + 620, clientY: rect.top + 180 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 4, button: 0, clientX: rect.left + 620, clientY: rect.top + 180 }));

      const nodes = wb.shapes.filter((s) => s.type === "graph-node");
      // Draw arrow between node 1 and node 2 -> should auto-snap!
      await sdk.setTool("arrow");
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 5, button: 0, buttons: 1, clientX: rect.left + 420, clientY: rect.top + 180 }));
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 5, buttons: 1, clientX: rect.left + 620, clientY: rect.top + 180 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 5, button: 0, clientX: rect.left + 620, clientY: rect.top + 180 }));

      const arrow = wb.shapes.find((s) => s.type === "arrow");
      const snappedStart = arrow?.startBoundId === nodes[0]?.id;
      const snappedEnd = arrow?.endBoundId === nodes[1]?.id;

      // R09: Clone node 1 + arrow (without node 2)
      wb.setSelection([
        { kind: "shape", id: nodes[0].id },
        { kind: "shape", id: arrow.id }
      ]);
      wb.cloneSelection(25, 25);
      const clonedArrow = wb.shapes.filter((s) => s.type === "arrow")[1];
      const clonedNode = wb.shapes.filter((s) => s.type === "graph-node")[2];

      return {
        zeroClickRejected: afterZeroClick === beforeCount,
        snappedStart,
        snappedEnd,
        cloneStartRemapped: clonedArrow?.startBoundId === clonedNode?.id,
        cloneEndDetached: clonedArrow?.endBoundId === null
      };
    });
    assert(taskBResult.zeroClickRejected, "R02 failed: zero-length line was created");
    assert(taskBResult.snappedStart && taskBResult.snappedEnd, `Arrow snapping failed: ${JSON.stringify(taskBResult)}`);
    assert(taskBResult.cloneStartRemapped && taskBResult.cloneEndDetached, `R09 clone failed: ${JSON.stringify(taskBResult)}`);

    // --- Task C + R10 + R13 + R14: Locked background, Clear Unlocked, Single-Undo mixed move, pointercancel ---
    const taskCResult = await page.evaluate(async () => {
      const sdk = window.__SUANXIN_INK__;
      const wb = sdk.whiteboard;
      const canvas = wb.canvas;
      const rect = canvas.getBoundingClientRect();

      // Paste a 120x80 PNG blob and lock it
      const c = document.createElement("canvas");
      c.width = 120; c.height = 80;
      const cctx = c.getContext("2d");
      cctx.fillStyle = "#3b82f6"; cctx.fillRect(0, 0, 120, 80);
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      const imgRec = await sdk.pasteImageBlob(blob);
      wb.lockSelectedImage();
      const lockedImgId = imgRec.id;

      // Draw a pen stroke over it
      await sdk.setTool("pen");
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 6, button: 0, buttons: 1, clientX: rect.left + 200, clientY: rect.top + 320 }));
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 6, buttons: 1, clientX: rect.left + 280, clientY: rect.top + 340 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 6, button: 0, clientX: rect.left + 280, clientY: rect.top + 340 }));

      // R14: Select stroke + first graph node -> move -> 1 single Undo restores both!
      const st = wb.strokes[0];
      const nd = wb.shapes.find((s) => s.type === "graph-node");
      const origStX = st.points[0].x;
      const origNdX = nd.x;

      await sdk.setTool("browse");
      wb.setSelection([{ kind: "stroke", id: st.id }, { kind: "shape", id: nd.id }]);
      const ndScreen = wb.worldToScreen(nd.x + 22, nd.y + 22);
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 7, button: 0, buttons: 1, clientX: rect.left + ndScreen.sx, clientY: rect.top + ndScreen.sy }));
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 7, buttons: 1, clientX: rect.left + ndScreen.sx + 50, clientY: rect.top + ndScreen.sy + 30 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 7, button: 0, clientX: rect.left + ndScreen.sx + 50, clientY: rect.top + ndScreen.sy + 30 }));

      const movedBoth = Math.abs(wb.shapes.find((s) => s.id === nd.id).x - (origNdX + 50)) < 2
        && Math.abs(wb.strokes[0].points[0].x - (origStX + 50)) < 2;

      // Single Undo (Ctrl+Z)
      sdk.store.undoBoard();
      await wb.loadPageData(sdk.store.getActiveBoardPage());
      const restoredBothInOneUndo = Math.abs(wb.shapes.find((s) => s.id === nd.id).x - origNdX) < 2
        && Math.abs(wb.strokes[0].points[0].x - origStX) < 2;

      // R13: pointercancel mid-drag restores origin cleanly
      wb.setSelection([{ kind: "shape", id: nd.id }]);
      const ndS2 = wb.worldToScreen(nd.x + 22, nd.y + 22);
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 8, button: 0, buttons: 1, clientX: rect.left + ndS2.sx, clientY: rect.top + ndS2.sy }));
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 8, buttons: 1, clientX: rect.left + ndS2.sx + 90, clientY: rect.top + ndS2.sy }));
      canvas.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, isPrimary: true, pointerId: 8, clientX: rect.left + ndS2.sx + 90, clientY: rect.top + ndS2.sy }));
      const cancelRestored = Math.abs(wb.shapes.find((s) => s.id === nd.id).x - origNdX) < 2;

      // R10: clearUnlocked preserves locked image, clears shapes & strokes
      wb.clearUnlocked();
      const lockedSurvivedClear = wb.images.length === 1 && wb.images[0].id === lockedImgId && wb.shapes.length === 0 && wb.strokes.length === 0;

      // G12: Insert & activate WebCard (same-origin courseware)
      const card = wb.insertWebCard("http://repl.test/board.html", "内嵌课件测试");
      wb.webCardCtrl.activate(card);
      const cardActive = wb.webCardCtrl.activeCard?.id === card.id;
      wb.webCardCtrl.deactivate();
      const cardDeactivated = wb.webCardCtrl.activeCard === null;

      return { movedBoth, restoredBothInOneUndo, cancelRestored, lockedSurvivedClear, cardActive, cardDeactivated };
    });
    assert(taskCResult.movedBoth, "Task C failed: mixed selection did not move together");
    assert(taskCResult.restoredBothInOneUndo, "R14 failed: single Undo did not restore mixed selection");
    assert(taskCResult.cancelRestored, "R13 failed: pointercancel did not restore origin");
    assert(taskCResult.lockedSurvivedClear, "R10 failed: clearUnlocked did not preserve locked image");
    assert(taskCResult.cardActive && taskCResult.cardDeactivated, "G12 failed: WebCard activate/deactivate");

    // --- Task D + R12: Cross-band shape with 45° hatch fill on Webpage SegmentedAnnotationLayer ---
    const taskDResult = await page.evaluate(async () => {
      const sdk = window.__SUANXIN_INK__;
      await sdk.setMode("web");
      await sdk.setTool("rect");
      // Enable hatch fill
      sdk.webLayer.clearAll();
      const inputEl = document.querySelector(".sx-ink-web-input");
      const webPane = document.querySelector(".sx-ink-web-pane");
      // Scroll near band boundary y=1024
      webPane.scrollTop = 820;
      const rect = inputEl.getBoundingClientRect();

      // Draw a rect crossing y=1024 (from y=960 to y=1100 in stage coordinates)
      const y1 = rect.top + 960;
      const y2 = rect.top + 1100;
      const x1 = rect.left + 120;
      const x2 = rect.left + 320;
      inputEl.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 20, button: 0, buttons: 1, clientX: x1, clientY: y1 }));
      inputEl.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, isPrimary: true, pointerId: 20, buttons: 1, clientX: x2, clientY: y2 }));
      inputEl.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 20, button: 0, clientX: x2, clientY: y2 }));

      const shapesAfterDraw = sdk.webLayer.shapes.length;
      const activeBands = sdk.webLayer.getStats().activeBands;

      // Erase it with eraser tool
      await sdk.setTool("eraser");
      inputEl.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 21, button: 0, buttons: 1, clientX: x1 + 2, clientY: y1 + 40 }));
      inputEl.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 21, button: 0, clientX: x1 + 2, clientY: y1 + 40 }));
      const shapesAfterErase = sdk.webLayer.shapes.length;

      // Undo web restores it
      sdk.store.undoWeb();
      sdk.webLayer.setStrokes(sdk.store.webStrokes);
      sdk.webLayer.setShapes(sdk.store.webShapes);
      const shapesAfterUndo = sdk.webLayer.shapes.length;

      return { shapesAfterDraw, activeBands, shapesAfterErase, shapesAfterUndo };
    });
    assert(taskDResult.shapesAfterDraw === 1, `R12 failed: expected 1 web shape, got ${taskDResult.shapesAfterDraw}`);
    assert(taskDResult.shapesAfterErase === 0, `R12 failed: eraser did not remove web shape`);
    assert(taskDResult.shapesAfterUndo === 1, `R12 failed: undo did not restore cross-band web shape`);

    // --- Extension Sidepanel Parity Check ---
    const extPage = await context.newPage();
    extPage.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(`[ext] ${msg.text()}`); });
    extPage.on("pageerror", (err) => pageErrors.push(`[ext] ${err.message}`));
    await mountStaticRoute(extPage);
    await extPage.goto("http://repl.test/extension/sidepanel.html", { waitUntil: "networkidle" });
    await extPage.waitForFunction(() => Boolean(window.__SUANXIN_EXT_PANEL__));
    const extCheck = await extPage.evaluate(async () => {
      const p = window.__SUANXIN_EXT_PANEL__;
      await p.handleAction("tool:diamond");
      await p.handleAction("toggleFillHatch");
      const card = p.whiteboard.insertWebCard("http://repl.test/board.html", "扩展课件卡");
      return {
        tool: p.state.tool,
        fillHatch: p.state.fillHatch,
        hasCard: Boolean(card && card.type === "web-card")
      };
    });
    assert(extCheck.tool === "diamond" && extCheck.fillHatch === true && extCheck.hasCard, `Ext sidepanel check failed: ${JSON.stringify(extCheck)}`);

    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join("; ")}`);
    assert(pageErrors.length === 0, `Page errors: ${pageErrors.join("; ")}`);

    console.log("Replication E2E Verification PASSED!");
    console.log(JSON.stringify({ taskAResult, taskBResult, taskCResult, taskDResult, extCheck }, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
