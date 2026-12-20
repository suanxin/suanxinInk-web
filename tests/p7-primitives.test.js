// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import {
  PAPER_TEMPLATES,
  createArrayPrimitive,
  createGraphNodePrimitive,
  createMatrixPrimitive,
  createTextPrimitive,
  getShapeBounds,
  hitTestShape,
  moveShapeBy,
  renderShapeToContext,
  resizeShapeByHandle
} from "../src/sdk/shapes.js";

function makeMockCtx() {
  const calls = [];
  const noop = (name) => (...args) => calls.push([name, ...args]);
  return {
    calls,
    save: noop("save"),
    restore: noop("restore"),
    beginPath: noop("beginPath"),
    moveTo: noop("moveTo"),
    lineTo: noop("lineTo"),
    quadraticCurveTo: noop("quadraticCurveTo"),
    bezierCurveTo: noop("bezierCurveTo"),
    closePath: noop("closePath"),
    stroke: noop("stroke"),
    fill: noop("fill"),
    rect: noop("rect"),
    strokeRect: noop("strokeRect"),
    fillRect: noop("fillRect"),
    arc: noop("arc"),
    ellipse: noop("ellipse"),
    fillText: noop("fillText"),
    measureText: (s) => ({ width: String(s).length * 10 })
  };
}

test("P7 algorithm primitives generate valid bounds and metadata", () => {
  const arr = createArrayPrimitive(100, 200, ["3", "1", "4", "1", "5", "9"], "#1d4ed8");
  assert.equal(arr.type, "array");
  assert.equal(arr.values.length, 6);
  const ab = getShapeBounds(arr);
  assert.ok(ab.width > 200 && ab.height > 40);

  const mat = createMatrixPrimitive(50, 50, 4, 5);
  assert.equal(mat.type, "matrix");
  assert.equal(mat.rows, 4);
  assert.equal(mat.cols, 5);

  const node = createGraphNodePrimitive(300, 300, "3");
  assert.equal(node.type, "graph-node");
  assert.equal(node.label, "3");

  const txt = createTextPrimitive(120, 80, "O(N log N)");
  assert.equal(txt.type, "text");
  assert.equal(txt.text, "O(N log N)");
});

test("P7 shape hit-testing, move, and resize handles work consistently", () => {
  const rect = {
    id: "r1",
    type: "rect",
    x: 100,
    y: 100,
    width: 160,
    height: 90,
    color: "#dc2626",
    strokeWidth: 3,
    rough: true
  };
  assert.equal(hitTestShape([rect], 180, 145), rect);
  assert.equal(hitTestShape([rect], 10, 10), null);

  moveShapeBy(rect, structuredClone(rect), 40, -20);
  assert.equal(rect.x, 140);
  assert.equal(rect.y, 80);

  const orig = structuredClone(rect);
  resizeShapeByHandle(rect, orig, "se", 30, 20);
  assert.equal(rect.width, 190);
  assert.equal(rect.height, 110);

  const arrow = {
    id: "a1",
    type: "arrow",
    x: 0,
    y: 0,
    x2: 100,
    y2: 0,
    color: "#0f172a",
    strokeWidth: 3,
    rough: true
  };
  assert.equal(hitTestShape([arrow], 50, 4), arrow);
  assert.equal(hitTestShape([arrow], 50, 40), null);
  moveShapeBy(arrow, structuredClone(arrow), 10, 15);
  assert.equal(arrow.x, 10);
  assert.equal(arrow.y2, 15);
});

test("P7 Rough-style renderer draws all geometry and algorithm primitives without errors", () => {
  const shapes = [
    { id: "s1", type: "line", x: 0, y: 0, x2: 100, y2: 50, color: "#111", strokeWidth: 3, rough: true },
    { id: "s2", type: "arrow", x: 0, y: 0, x2: 120, y2: 80, color: "#dc2626", strokeWidth: 3, rough: true },
    { id: "s3", type: "rect", x: 10, y: 20, width: 120, height: 80, color: "#2563eb", strokeWidth: 3, rough: true },
    { id: "s4", type: "ellipse", x: 50, y: 50, width: 100, height: 60, color: "#16a34a", strokeWidth: 3, rough: true },
    createTextPrimitive(20, 20, "dp[i][j]"),
    createArrayPrimitive(20, 120),
    createMatrixPrimitive(20, 220, 3, 4),
    createGraphNodePrimitive(240, 240, "1")
  ];
  for (const s of shapes) {
    const ctx = makeMockCtx();
    renderShapeToContext(ctx, s);
    assert.ok(ctx.calls.length > 0, `expected draw calls for ${s.type}`);
  }
});

test("P7 paper templates include dot, grid, ruled, blank, and chalkboard", () => {
  for (const key of ["dot", "grid", "ruled", "blank", "chalkboard"]) {
    assert.ok(PAPER_TEMPLATES[key], `missing paper template ${key}`);
    assert.ok(typeof PAPER_TEMPLATES[key].bg === "string");
    assert.ok(typeof PAPER_TEMPLATES[key].label === "string");
  }
});
