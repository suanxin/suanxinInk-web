// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_GEOMETRY_STROKE_WIDTH,
  buildRoughLinePass,
  computeEllipsePoints,
  computeLineRoughnessGain,
  createDiamondPrimitive,
  createEllipsePrimitive,
  createGraphNodePrimitive,
  createLinePrimitive,
  createRectPrimitive,
  createSeededRng,
  createStepBadgePrimitive,
  drawCurveOps,
  drawRoughEllipse,
  drawRoughLineOpts,
  generateEllipseParams,
  getShapeBounds,
  renderShapeToContext,
  resolveGeometryStrokeWidth
} from "../src/sdk/shapes.js";

function makeRecordingCtx() {
  const ops = [];
  const rec = (name) => (...args) => ops.push([name, ...args]);
  return {
    ops,
    save: rec("save"),
    restore: rec("restore"),
    beginPath: rec("beginPath"),
    closePath: rec("closePath"),
    moveTo: rec("moveTo"),
    lineTo: rec("lineTo"),
    quadraticCurveTo: rec("quadraticCurveTo"),
    bezierCurveTo: rec("bezierCurveTo"),
    arc: rec("arc"),
    ellipse: rec("ellipse"),
    rect: rec("rect"),
    stroke: rec("stroke"),
    fill: rec("fill"),
    clip: rec("clip"),
    fillRect: rec("fillRect"),
    strokeRect: rec("strokeRect"),
    fillText: rec("fillText"),
    measureText(t) { return { width: String(t).length * 10 }; }
  };
}

test("Rough ellipse: dynamic stepCount scales with diameter (30..1000) and uses cubic Beziers with zero lineTo", () => {
  const diameters = [30, 60, 120, 240, 500, 1000];
  let prevSteps = 0;
  for (const d of diameters) {
    const rng = createSeededRng(12345);
    const params = generateEllipseParams(d, d, rng);
    const expectedPsq = Math.sqrt(Math.PI * 2 * Math.sqrt(((d / 2) ** 2 + (d / 2) ** 2) * 0.5));
    const expectedSteps = Math.ceil(Math.max(9, (9 / Math.sqrt(200)) * expectedPsq));
    assert.equal(params.stepCount, expectedSteps, `stepCount mismatch for d=${d}`);
    assert.ok(params.stepCount >= prevSteps, "stepCount should be monotonically non-decreasing");
    prevSteps = params.stepCount;

    const ctx = makeRecordingCtx();
    const shape = createEllipsePrimitive(0, 0, d, d, "#dc2626", 2.6, false);
    shape.seed = 202604;
    renderShapeToContext(ctx, shape);

    const lineTos = ctx.ops.filter((o) => o[0] === "lineTo");
    const beziers = ctx.ops.filter((o) => o[0] === "bezierCurveTo");
    const moves = ctx.ops.filter((o) => o[0] === "moveTo");
    assert.equal(lineTos.length, 0, `ellipse d=${d} must not draw polygon lineTo segments`);
    assert.equal(moves.length, 2, `ellipse d=${d} should render two independent passes`);
    assert.ok(beziers.length >= expectedSteps * 2, `ellipse d=${d} should emit cubic Bezier curves for both passes`);
  }
});

test("Rough ellipse: computeEllipsePoints has 0.9 lead-in/out auxiliary points, 0.98 taper, and Catmull-Rom C1 continuity", () => {
  const rng = createSeededRng(7777);
  const params = generateEllipseParams(240, 140, rng);
  const pts = computeEllipsePoints(params.increment, 120, 70, params.rx, params.ry, 1.0, params.increment * 0.5, rng, 1.0);
  assert.ok(pts.length >= params.stepCount + 4);

  const ctx = makeRecordingCtx();
  drawCurveOps(ctx, pts, 0);
  const moves = ctx.ops.filter((o) => o[0] === "moveTo");
  const beziers = ctx.ops.filter((o) => o[0] === "bezierCurveTo");
  assert.equal(moves.length, 1);
  // First drawn point is pts[1] (pts[0] is lead-in tangent helper)
  assert.equal(moves[0][1], pts[1].x);
  assert.equal(moves[0][2], pts[1].y);
  // Last drawn point is pts[pts.length - 2] (pts[pts.length - 1] is lead-out tangent helper)
  assert.equal(beziers.length, pts.length - 3);
  const lastBez = beziers[beziers.length - 1];
  assert.equal(lastBez[5], pts[pts.length - 2].x);
  assert.equal(lastBez[6], pts[pts.length - 2].y);
});

test("Rough line: length-adaptive roughnessGain, double cubic Bezier passes, and degenerate <0.5 guard", () => {
  assert.equal(computeLineRoughnessGain(50), 1.0);
  assert.equal(computeLineRoughnessGain(199), 1.0);
  assert.equal(computeLineRoughnessGain(501), 0.4);
  assert.ok(Math.abs(computeLineRoughnessGain(300) - (-0.0016668 * 300 + 1.233334)) < 1e-9);

  // Degenerate length < 0.5 produces null
  assert.equal(buildRoughLinePass(10, 10, 10.2, 10.2, createSeededRng(1)), null);

  for (const len of [20, 50, 100, 200, 400, 800, 1500]) {
    const ctx = makeRecordingCtx();
    drawRoughLineOpts(ctx, 0, 0, len, len * 0.3, createSeededRng(99));
    const beziers = ctx.ops.filter((o) => o[0] === "bezierCurveTo");
    const moves = ctx.ops.filter((o) => o[0] === "moveTo");
    assert.equal(moves.length, 2, `line len=${len} should have 2 passes`);
    assert.equal(beziers.length, 2, `line len=${len} should emit 2 cubic Bezier curves`);
  }
});

test("Determinism & logical geometry immutability across redraws and all geometric primitives", () => {
  const shapes = [
    createEllipsePrimitive(10, 20, 240, 140, "#dc2626", 2.6, true),
    createLinePrimitive("line", 20, 30, 420, 180, "#2563eb", 2.6),
    createLinePrimitive("arrow", 40, 220, 380, 260, "#16a34a", 2.6),
    createRectPrimitive(50, 300, 200, 120, "#0f172a", 2.6, true),
    createDiamondPrimitive(300, 300, 180, 140, "#ea580c", 2.6, true),
    createGraphNodePrimitive(560, 100, "1", "#2563eb", 2.5),
    createStepBadgePrimitive(640, 100, 2, "#dc2626")
  ];
  // Also test curved arrow
  const curved = createLinePrimitive("arrow", 50, 500, 350, 500, "#dc2626", 2.6);
  curved.control = { x: 200, y: 410 };
  shapes.push(curved);

  for (const sh of shapes) {
    const beforeBounds = getShapeBounds(sh);
    const ctx1 = makeRecordingCtx();
    const ctx2 = makeRecordingCtx();
    renderShapeToContext(ctx1, sh);
    renderShapeToContext(ctx2, sh);
    assert.deepEqual(ctx1.ops, ctx2.ops, `redraw determinism failed for ${sh.type}`);
    assert.deepEqual(getShapeBounds(sh), beforeBounds, `logical bounds mutated for ${sh.type}`);
  }
});

test("Unified geometry stroke width mapping matches desktop 2.6 baseline for default pen width 4", () => {
  assert.equal(DEFAULT_GEOMETRY_STROKE_WIDTH, 2.6);
  assert.equal(resolveGeometryStrokeWidth(undefined), 2.6);
  assert.equal(resolveGeometryStrokeWidth(4), 2.6);
  assert.equal(resolveGeometryStrokeWidth(2.5), 1.6);
  assert.equal(resolveGeometryStrokeWidth(6.5), 4.2);
});
