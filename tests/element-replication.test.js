// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import {
  computeAnchorPoint,
  createArrayFromDrag,
  createDiamondPrimitive,
  createEllipsePrimitive,
  createGraphNodePrimitive,
  createLinePrimitive,
  createMatrixFromDrag,
  createRectPrimitive,
  createStepBadgePrimitive,
  createTextPrimitive,
  createWebCardPrimitive,
  getLineMidpoint,
  getShapeVisualBounds,
  hitTestSingleShape,
  migrateLegacyShapes,
  renderShapeToContext,
  solveControlFromDrag
} from "../src/sdk/shapes.js";
import { cloneItemsWithTopology } from "../src/sdk/connectors.js";
import {
  clearUnlockedPage,
  deleteUnlockedSelection,
  hitTestUnified,
  selectByMarquee,
  toggleLockSelection
} from "../src/sdk/selection.js";
import { nextCellCoord } from "../src/sdk/inline-editor.js";
import { TempInkManager, recognizeInkShape } from "../src/sdk/ink-recognizer.js";
import { SdkDocumentStore, createSdkMemoryStorage } from "../src/sdk/storage.js";

function makeMockCtx() {
  return {
    save() {}, restore() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, quadraticCurveTo() {}, bezierCurveTo() {}, arc() {}, ellipse() {},
    rect() {}, roundRect() {}, stroke() {}, fill() {}, clip() {},
    fillRect() {}, strokeRect() {}, fillText() {}, drawImage() {},
    setLineDash() {}, measureText(t) { return { width: String(t).length * 10 }; }
  };
}

test("R01 & G02-G04: exact geometric hit-testing rejects diagonal arrow bbox corner and hollow eraser interior", () => {
  const arrow = createLinePrimitive("arrow", 0, 0, 300, 300, "#dc2626", 3);
  // Corner of bbox far from diagonal must NOT hit
  assert.equal(hitTestSingleShape(arrow, 0, 255, 8), false);
  // Point on diagonal must hit
  assert.equal(hitTestSingleShape(arrow, 150, 150, 8), true);

  // Hollow rect: eraser ignores hollow center, hits border; select hits interior
  const rect = createRectPrimitive(0, 0, 200, 120, "#2563eb", 3, false);
  assert.equal(hitTestSingleShape(rect, 100, 60, 8, { forEraser: true }), false);
  assert.equal(hitTestSingleShape(rect, 100, 2, 8, { forEraser: true }), true);
  assert.equal(hitTestSingleShape(rect, 100, 60, 8), true);

  // Hatched rect: eraser hits interior
  const hatchedRect = createRectPrimitive(0, 0, 200, 120, "#2563eb", 3, true);
  assert.equal(hitTestSingleShape(hatchedRect, 100, 60, 8, { forEraser: true }), true);

  // Diamond: bbox corner misses, center hits
  const diamond = createDiamondPrimitive(0, 0, 200, 200, "#16a34a", 3, true);
  assert.equal(hitTestSingleShape(diamond, 10, 10, 4), false);
  assert.equal(hitTestSingleShape(diamond, 100, 100, 4), true);

  // Ellipse: bbox corner misses, perimeter hits
  const ellipse = createEllipsePrimitive(0, 0, 200, 100, "#ea580c", 3, false);
  assert.equal(hitTestSingleShape(ellipse, 5, 5, 4), false);
  assert.equal(hitTestSingleShape(ellipse, 100, 0, 8), true);
});

test("R03: quadratic Bezier midpoint drag solves control = 2M - 0.5(S+E) and straightens cleanly", () => {
  const line = createLinePrimitive("line", 0, 0, 200, 0, "#0f172a", 3);
  line.control = solveControlFromDrag({ x: line.x, y: line.y }, { x: line.x2, y: line.y2 }, { x: 100, y: 60 });
  assert.deepEqual(line.control, { x: 100, y: 120 });
  const mid = getLineMidpoint(line);
  assert.equal(mid.x, 100);
  assert.equal(mid.y, 60);

  // Straighten back to chord
  line.control = null;
  const straightMid = getLineMidpoint(line);
  assert.equal(straightMid.x, 100);
  assert.equal(straightMid.y, 0);
});

test("R04: exact ellipse, diamond, circle, and rect anchor intersections", () => {
  const ellipse = createEllipsePrimitive(-120, -30, 240, 60, "#0f172a", 3);
  const a = computeAnchorPoint(ellipse, 120, 30);
  assert.ok(Math.abs(a.x - 84.8528) < 0.1, `expected ~84.85, got ${a.x}`);
  assert.ok(Math.abs(a.y - 21.2132) < 0.1, `expected ~21.21, got ${a.y}`);

  const node = createGraphNodePrimitive(100, 100, "1");
  const na = computeAnchorPoint(node, 200, 100);
  assert.ok(Math.abs(na.x - 122) < 0.01);
  assert.ok(Math.abs(na.y - 100) < 0.01);

  const dia = createDiamondPrimitive(-100, -100, 200, 200);
  const da = computeAnchorPoint(dia, 100, 100);
  assert.ok(Math.abs(da.x - 50) < 0.01);
  assert.ok(Math.abs(da.y - 50) < 0.01);
});

test("R06: drag-creating Array leftward and upward preserves orientation, count, and bounds", () => {
  const horiz = createArrayFromDrag(500, 200, 240, 200);
  assert.equal(horiz.isVertical, false);
  assert.equal(horiz.values.length, 5);
  assert.equal(horiz.x, 240);
  assert.equal(horiz.width, 260);

  const vert = createArrayFromDrag(100, 300, 100, 124);
  assert.equal(vert.isVertical, true);
  assert.equal(vert.values.length, 4);
  assert.equal(vert.y, 124);
  assert.equal(vert.height, 176);
});

test("R07: Matrix drag-create preserves cell strings ('27', '0', '01') and cell keyboard navigation", () => {
  // 2x3 matrix = rowHeader(36) + 3*52 = 192 width, (2+1)*44 = 132 height
  const mat = createMatrixFromDrag(100, 100, 100 + 36 + 3 * 52, 100 + 3 * 44);
  assert.equal(mat.rows, 2);
  assert.equal(mat.cols, 3);
  mat.cells[1][2] = "27";
  mat.cells[0][0] = "0";
  mat.cells[0][1] = "01";
  assert.equal(mat.cells[1][2], "27");
  assert.equal(mat.cells[0][0], "0");
  assert.equal(mat.cells[0][1], "01");

  assert.deepEqual(nextCellCoord(mat, 0, 0, "Tab", false), { row: 0, col: 1 });
  assert.deepEqual(nextCellCoord(mat, 0, 2, "Tab", false), { row: 1, col: 0 });
  assert.deepEqual(nextCellCoord(mat, 1, 0, "Tab", true), { row: 0, col: 2 });
  assert.deepEqual(nextCellCoord(mat, 0, 1, "Enter", false), { row: 1, col: 1 });
  assert.deepEqual(nextCellCoord(mat, 1, 2, "Tab", false), { row: 0, col: 0 });
});

test("R09: cloneItemsWithTopology remaps internal bindings and detaches external bindings", () => {
  const nodeA = createGraphNodePrimitive(100, 100, "1");
  const nodeB = createGraphNodePrimitive(300, 100, "2");
  const edge = createLinePrimitive("arrow", 122, 100, 278, 100);
  edge.startBoundId = nodeA.id;
  edge.endBoundId = nodeB.id;

  // Partial clone: A + edge (without B)
  const partial = cloneItemsWithTopology({ strokes: [], shapes: [nodeA, edge], images: [] }, 20, 20);
  const aPrime = partial.shapes.find((s) => s.type === "graph-node");
  const edgePrime = partial.shapes.find((s) => s.type === "arrow");
  assert.equal(edgePrime.startBoundId, aPrime.id);
  assert.equal(edgePrime.endBoundId, null);

  // Full clone: A + B + edge
  const full = cloneItemsWithTopology({ strokes: [], shapes: [nodeA, nodeB, edge], images: [] }, 30, 30);
  const fA = full.shapes.find((s) => s.type === "graph-node" && s.label === "1");
  const fB = full.shapes.find((s) => s.type === "graph-node" && s.label === "2");
  const fEdge = full.shapes.find((s) => s.type === "arrow");
  assert.equal(fEdge.startBoundId, fA.id);
  assert.equal(fEdge.endBoundId, fB.id);
});

test("R10: tiered locking protects locked image during foreground hit, marquee, delete, and clearUnlocked", () => {
  const img = { id: "img_bg", blobId: "b1", x: 0, y: 0, width: 600, height: 400, locked: true };
  const node = createGraphNodePrimitive(200, 200, "1");
  const stroke = { id: "st_1", tool: "pen", color: "#dc2626", width: 4, points: [{ x: 100, y: 100 }, { x: 150, y: 150 }], locked: false };
  const page = { strokes: [stroke], shapes: [node], images: [img] };

  // Clicking on node over locked image hits unlocked node first
  const hit1 = hitTestUnified(page, 200, 200, 8);
  assert.equal(hit1.kind, "shape");
  assert.equal(hit1.id, node.id);
  assert.equal(hit1.item.locked, false);

  // Marquee over entire page selects ONLY unlocked items
  const marquee = selectByMarquee(page, { x: -10, y: -10, width: 650, height: 450 });
  assert.equal(marquee.some((r) => r.kind === "image"), false);
  assert.equal(marquee.length, 2);

  // Clicking empty area over locked image falls back to locked image so user can unlock it
  const hitLocked = hitTestUnified(page, 500, 350, 8);
  assert.equal(hitLocked.kind, "image");
  assert.equal(hitLocked.id, img.id);
  assert.equal(hitLocked.item.locked, true);

  // deleteUnlockedSelection skips locked image
  assert.equal(deleteUnlockedSelection([{ kind: "image", id: img.id }], page), 0);
  assert.equal(page.images.length, 1);

  // clearUnlockedPage clears node & stroke, preserves locked image
  assert.equal(clearUnlockedPage(page), 2);
  assert.equal(page.images.length, 1);
  assert.equal(page.shapes.length, 0);
  assert.equal(page.strokes.length, 0);

  // Unlocking via toggleLockSelection works
  assert.equal(toggleLockSelection([{ kind: "image", id: img.id }], page), true);
  assert.equal(img.locked, false);
});

test("G01: hold-to-shape recognizer detects line, rect, diamond, ellipse, and TempInkManager expires cleanly (R15)", () => {
  const linePts = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, y: 50 }));
  const recLine = recognizeInkShape(linePts, { color: "#dc2626", width: 3 });
  assert.equal(recLine?.type, "line");
  assert.equal(recLine.y, recLine.y2);

  // Fast mouse line with only 4 sampled points still recognizes cleanly
  const fastLinePts = [
    { x: 0, y: 100 },
    { x: 40, y: 101 },
    { x: 90, y: 99 },
    { x: 140, y: 100 }
  ];
  const recFastLine = recognizeInkShape(fastLinePts, { color: "#dc2626", strokeWidth: 2.6 });
  assert.equal(recFastLine?.type, "line");

  // Long-shaft single-stroke arrow with compact arrowhead (>93% arc length tip)
  const arrowPts = [
    ...Array.from({ length: 16 }, (_, i) => ({ x: i * 20, y: 200 })),
    { x: 288, y: 188 }
  ];
  const recArrow = recognizeInkShape(arrowPts, { color: "#dc2626", strokeWidth: 2.6 });
  assert.equal(recArrow?.type, "arrow");

  const circlePts = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 39) * Math.PI * 2;
    return { x: 200 + Math.cos(a) * 60, y: 200 + Math.sin(a) * 60 };
  });
  const recCircle = recognizeInkShape(circlePts, { color: "#2563eb", width: 3 });
  assert.equal(recCircle?.type, "ellipse");

  const rectPts = [
    ...Array.from({ length: 10 }, (_, i) => ({ x: 100 + i * 20, y: 100 })),
    ...Array.from({ length: 10 }, (_, i) => ({ x: 280, y: 100 + i * 12 })),
    ...Array.from({ length: 10 }, (_, i) => ({ x: 280 - i * 20, y: 208 })),
    ...Array.from({ length: 10 }, (_, i) => ({ x: 100, y: 208 - i * 12 }))
  ];
  const recRect = recognizeInkShape(rectPts, { color: "#16a34a", width: 3 });
  assert.equal(recRect?.type, "rect");

  const mgr = new TempInkManager();
  mgr.add("stroke", { id: "tmp1" }, 1000);
  assert.equal(mgr.getRenderList(2000).length, 1);
  assert.equal(mgr.getRenderList(2000)[0].alpha, 1);
  const fading = mgr.getRenderList(3000);
  assert.equal(fading.length, 1);
  assert.ok(fading[0].alpha > 0 && fading[0].alpha < 1);
  assert.equal(mgr.getRenderList(3300).length, 0);
});

test("R16: legacy migration adjusts old array/matrix/arrow once and is idempotent on repeat saves", () => {
  const legacy = [
    { id: "arr_old", type: "array", x: 100, y: 100, width: 300, height: 50, values: ["1", "2", "3"] },
    { id: "mat_old", type: "matrix", x: 100, y: 200, rows: 3, cols: 3, cellWidth: 48, cellHeight: 40, cells: [["", "", ""], ["", "", ""], ["", "", ""]] },
    { id: "lin_old", type: "arrow", x: 0, y: 0, x2: 100, y2: 100 }
  ];
  const migrated1 = migrateLegacyShapes(legacy);
  assert.equal(migrated1[0].y, 122);
  assert.equal(migrated1[0].layoutVersion, 2);
  assert.equal(migrated1[1].layoutVersion, 2);
  assert.equal(migrated1[1].rowHeaderWidth, 36);
  assert.equal(migrated1[2].layoutVersion, 2);

  // Running migration a second time must be a strict no-op
  const migrated2 = migrateLegacyShapes(migrated1);
  assert.deepEqual(migrated2, migrated1);
});

test("R11 & R12: SdkDocumentStore persists and undoes webShapes alongside webStrokes with URL lock", async () => {
  const storage = createSdkMemoryStorage();
  const store = new SdkDocumentStore({ storage, initialUrl: "https://example.com/problem/1" });
  await store.loadCurrent();

  const rect = createRectPrimitive(100, 980, 200, 120, "#dc2626", 3, true);
  store.commitWebChange([], [rect]);
  await store.persist();
  assert.equal(store.webShapes.length, 1);

  assert.equal(store.undoWeb(), true);
  assert.equal(store.webShapes.length, 0);
  assert.equal(store.redoWeb(), true);
  assert.equal(store.webShapes.length, 1);

  store.commitBoardChange((p) => { p.shapes.push(createStepBadgePrimitive(50, 50, 1)); });
  store.setWhiteboardLocked(true);
  await store.switchUrl("https://example.com/problem/2");
  assert.equal(store.webShapes.length, 0);
  assert.equal(store.getActiveBoardPage().shapes.length, 1);
});

test("All G02-G12 shapes render cleanly on Canvas 2D without throwing", () => {
  const ctx = makeMockCtx();
  const shapes = [
    createRectPrimitive(10, 10, 120, 80, "#dc2626", 3, true),
    createDiamondPrimitive(150, 10, 120, 90, "#2563eb", 3, true),
    createEllipsePrimitive(290, 10, 120, 80, "#16a34a", 3, true),
    createLinePrimitive("arrow", 10, 120, 200, 180, "#0f172a", 3),
    createArrayFromDrag(10, 220, 260, 220),
    createMatrixFromDrag(10, 320, 292, 452),
    createGraphNodePrimitive(300, 240, "A"),
    createStepBadgePrimitive(360, 240, 1),
    createTextPrimitive(10, 460, "DP 状态转移"),
    createWebCardPrimitive(420, 10, "https://example.com", "可视化课件")
  ];
  for (const s of shapes) {
    renderShapeToContext(ctx, s);
    const vb = getShapeVisualBounds(s);
    assert.ok(vb.width > 0 && vb.height > 0);
  }
});
