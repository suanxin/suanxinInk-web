// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import { PointerStrokeGuard } from "../src/sdk/input-guard.js";
import { SdkDocumentStore, createSdkMemoryStorage } from "../src/sdk/storage.js";
import { computeResizedImageRect, hitTestImage, hitTestImageHandle } from "../src/sdk/whiteboard.js";

test("PointerStrokeGuard locks activePointerId, carries forward pen zero-pressure, and commits on cancel", () => {
  const guard = new PointerStrokeGuard();
  const start = guard.begin({ pointerId: 28, pointerType: "pen", button: 0, pressure: 0.22 });
  assert.equal(start.pointerId, 28);
  assert.equal(start.pressure, 0.22);

  // Interleaved ghost mouse event (pointerId: 1) MUST be dropped
  const ghost = guard.acceptMove({ pointerId: 1, pointerType: "mouse", pressure: 0.5 });
  assert.equal(ghost, null);

  // Mid-stroke Windows Ink zero-pressure glitch MUST carry forward 0.22 (NOT jump to 0.5)
  const glitch = guard.acceptMove({ pointerId: 28, pointerType: "pen", pressure: 0 });
  assert.equal(glitch.pressure, 0.22);

  // Normal next pressure updates lastValidPressure
  const next = guard.acceptMove({ pointerId: 28, pointerType: "pen", pressure: 0.41 });
  assert.equal(next.pressure, 0.41);

  // pointercancel from wrong pointerId ignored
  assert.equal(guard.end({ pointerId: 1 }, true).matched, false);
  assert.equal(guard.isActive(), true);

  // pointercancel from active pointer signals shouldCommit: true
  const cancelRes = guard.end({ pointerId: 28 }, true);
  assert.equal(cancelRes.matched, true);
  assert.equal(cancelRes.isCancel, true);
  assert.equal(cancelRes.shouldCommit, true);
  assert.equal(guard.isActive(), false);
});

test("SdkDocumentStore supports independent undo/redo, multi-page whiteboard, and whiteboard lock", async () => {
  const storage = createSdkMemoryStorage();
  const store = new SdkDocumentStore({
    storage,
    initialUrl: "https://suanxin.xyz/problem/1001"
  });
  await store.loadCurrent();

  // Independent undo/redo stacks
  store.commitWebChange([{ id: "w1", points: [{ x: 1, y: 1 }] }]);
  store.commitBoardChange((p) => p.strokes.push({ id: "b1", points: [{ x: 2, y: 2 }] }));

  assert.equal(store.undoBoard(), true);
  assert.equal(store.getActiveBoardPage().strokes.length, 0);
  assert.equal(store.webStrokes.length, 1); // Webpage stroke untouched!

  assert.equal(store.redoBoard(), true);
  assert.equal(store.getActiveBoardPage().strokes.length, 1);

  // Multi-page whiteboard
  store.addBoardPage();
  assert.equal(store.boardPages.length, 2);
  assert.equal(store.activeBoardIndex, 1);
  store.commitBoardChange((p) => p.strokes.push({ id: "b2_p2", points: [{ x: 5, y: 5 }] }));
  await store.persist();

  // Enable whiteboard lock and switch URL to /problem/1002
  store.setWhiteboardLocked(true);
  const sw = await store.switchUrl("https://suanxin.xyz/problem/1002");
  assert.equal(sw.switched, true);
  assert.equal(sw.snapshot.webStrokes.length, 0);
  assert.equal(sw.snapshot.boardPages.length, 2);
  assert.equal(sw.snapshot.activeBoardPage.strokes[0].id, "b2_p2");
});

test("Whiteboard pasted image hit testing and proportional corner resizing", () => {
  const img = { id: "img1", x: 100, y: 100, width: 200, height: 100 };
  assert.equal(hitTestImage([img], 150, 150)?.id, "img1");
  assert.equal(hitTestImage([img], 50, 50), null);
  assert.equal(hitTestImageHandle(img, 302, 198, 10), "se");
  assert.equal(hitTestImageHandle(img, 102, 103, 10), "nw");

  const resized = computeResizedImageRect(img, "se", 100, 40);
  assert.equal(resized.width, 300);
  assert.equal(resized.height, 150); // Preserves 2:1 aspect ratio
  assert.equal(resized.x, 100);
  assert.equal(resized.y, 100);
});

import { getStrokeOutline, renderStrokeToContext } from "../src/p3/band-model.js";

test("Pen stroke uses smooth quadratic Bezier outline fill without polluting serialized stroke fields", () => {
  const stroke = {
    id: "smooth_1",
    tool: "pen",
    color: "#dc2626",
    width: 4,
    points: [
      { x: 10, y: 10, pressure: 0.3 },
      { x: 12, y: 11, pressure: 0.45 },
      { x: 15, y: 14, pressure: 0.6 },
      { x: 20, y: 15, pressure: 0.7 },
      { x: 26, y: 19, pressure: 0.5 }
    ]
  };
  const outline1 = getStrokeOutline(stroke);
  const outline2 = getStrokeOutline(stroke);
  assert.ok(outline1.length >= 6);
  assert.equal(outline1, outline2); // WeakMap cache hit
  assert.equal("outline" in stroke, false); // Does not bloat IndexedDB serialization

  let fillCount = 0;
  let strokeCount = 0;
  let quadCount = 0;
  const mockCtx = {
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() { quadCount += 1; },
    closePath() {},
    arc() {},
    fill() { fillCount += 1; },
    stroke() { strokeCount += 1; }
  };
  renderStrokeToContext(mockCtx, stroke);
  assert.equal(fillCount, 1);
  assert.equal(strokeCount, 0);
  assert.ok(quadCount >= 6);
});

import { isWebLayerInteractive } from "../src/sdk/index.js";

test("Orthogonal webAnnotationEnabled switch decouples webpage passthrough from whiteboard drawing tools", () => {
  // Default enabled + drawing tool -> webpage intercepts pointer for annotation
  assert.equal(isWebLayerInteractive({ webAnnotationEnabled: true, tool: "pen" }), true);
  assert.equal(isWebLayerInteractive({ webAnnotationEnabled: true, tool: "rect" }), true);
  // Disabled + drawing tool -> webpage passes through for browsing while whiteboard still uses pen/rect
  assert.equal(isWebLayerInteractive({ webAnnotationEnabled: false, tool: "pen" }), false);
  assert.equal(isWebLayerInteractive({ webAnnotationEnabled: false, tool: "eraser" }), false);
  // Browse tool always passes through regardless of webAnnotationEnabled
  assert.equal(isWebLayerInteractive({ webAnnotationEnabled: true, tool: "browse" }), false);
  assert.equal(isWebLayerInteractive({ webAnnotationEnabled: false, tool: "browse" }), false);
});

test("SdkDocumentStore web scratch session isolates fullscreen annotations, keeps whiteboard intact, and discards on exit", async () => {
  const storage = createSdkMemoryStorage();
  const store = new SdkDocumentStore({
    storage,
    initialUrl: "https://suanxin.xyz/learnunit/42/study"
  });
  await store.loadCurrent();

  // Original lecture annotations + whiteboard drawing
  store.commitWebChange(
    [{ id: "lec_stroke_1", points: [{ x: 10, y: 10 }] }],
    [{ id: "lec_shape_1", type: "rect", x: 0, y: 0, w: 50, h: 50 }]
  );
  store.commitBoardChange((p) => p.strokes.push({ id: "board_1", points: [{ x: 5, y: 5 }] }));
  await store.persist();

  // Enter scratch mode (e.g. pane-contained code playground fullscreen)
  assert.equal(store.enterWebScratch(), true);
  assert.equal(store.enterWebScratch(), false); // idempotent
  assert.equal(store.isWebScratchActive(), true);
  assert.equal(store.webStrokes.length, 0);
  assert.equal(store.webShapes.length, 0);
  assert.equal(store.getActiveBoardPage().strokes.length, 1);

  // Draw in scratch mode + draw on whiteboard + persist
  store.commitWebChange([{ id: "scratch_1", points: [{ x: 20, y: 20 }] }], []);
  store.commitBoardChange((p) => p.strokes.push({ id: "board_2", points: [{ x: 8, y: 8 }] }));
  await store.persist();

  // Persisted storage MUST retain original lecture strokes, NOT scratch strokes, while saving whiteboard changes
  const savedDuringScratch = await storage.getPage(store.currentUrlKey);
  assert.deepEqual(savedDuringScratch.webStrokes.map((s) => s.id), ["lec_stroke_1"]);
  assert.deepEqual(savedDuringScratch.webShapes.map((s) => s.id), ["lec_shape_1"]);
  assert.deepEqual(savedDuringScratch.boardPages[0].strokes.map((s) => s.id), ["board_1", "board_2"]);

  // Undo inside scratch works independently
  assert.equal(store.undoWeb(), true);
  assert.equal(store.webStrokes.length, 0);
  assert.equal(store.redoWeb(), true);
  assert.equal(store.webStrokes.length, 1);

  // Exit scratch mode -> discards scratch strokes and restores original lecture strokes & undo stack
  assert.equal(store.exitWebScratch(), true);
  assert.equal(store.isWebScratchActive(), false);
  assert.deepEqual(store.webStrokes.map((s) => s.id), ["lec_stroke_1"]);
  assert.deepEqual(store.webShapes.map((s) => s.id), ["lec_shape_1"]);
  assert.equal(store.webUndo.length, 1);
  assert.deepEqual(store.getActiveBoardPage().strokes.map((s) => s.id), ["board_1", "board_2"]);
});

import { getToolWidthCategory, getActiveCategoryWidth, setActiveCategoryWidth } from "../src/sdk/index.js";

test("Category-independent stroke width memory keeps pen, shape, and algo widths isolated", () => {
  const s = { tool: "pen", penWidth: 4, shapeWidth: 2.6, algoWidth: 2.0 };
  assert.equal(getToolWidthCategory("pen"), "pen");
  assert.equal(getToolWidthCategory("rect"), "shape");
  assert.equal(getToolWidthCategory("arrow"), "shape");
  assert.equal(getToolWidthCategory("array"), "algo");
  assert.equal(getToolWidthCategory("matrix"), "algo");
  assert.equal(getToolWidthCategory("graph-node"), "algo");

  // Adjust pen width -> does not affect shape or algo
  setActiveCategoryWidth(s, 6.5);
  assert.equal(s.penWidth, 6.5);
  assert.equal(s.shapeWidth, 2.6);
  assert.equal(s.algoWidth, 2.0);

  // Switch to rect -> reads 2.6, adjust to 4.0 -> pen remains 6.5
  s.tool = "rect";
  assert.equal(getActiveCategoryWidth(s), 2.6);
  setActiveCategoryWidth(s, 4.0);
  assert.equal(s.shapeWidth, 4.0);
  assert.equal(s.penWidth, 6.5);

  // Switch to array -> reads 2.0, adjust to 3.0 -> pen & shape unchanged
  s.tool = "array";
  assert.equal(getActiveCategoryWidth(s), 2.0);
  setActiveCategoryWidth(s, 3.0);
  assert.equal(s.algoWidth, 3.0);
  assert.equal(s.shapeWidth, 4.0);
  assert.equal(s.penWidth, 6.5);
});
