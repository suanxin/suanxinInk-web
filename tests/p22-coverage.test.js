// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import { ProgressiveTileCacheStrategy } from "../src/p2/strategies/progressive-tile-cache.js";
import { SpatialGrid } from "../src/p2/scene.js";
import { makeViewport, snapViewport } from "../src/p2/viewport.js";

function createMockCanvas(w = 100, h = 100) {
  const ops = [];
  const ctx = {
    fillStyle: "",
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "low",
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    fillRect() {},
    beginPath() {},
    moveTo() {},
    quadraticCurveTo() {},
    closePath() {},
    rect() {},
    clip() {},
    arc() {},
    fill() { ops.push({ type: "fill", color: this.fillStyle }); },
    drawImage() { ops.push({ type: "drawImage" }); }
  };
  return { width: w, height: h, ops, getContext() { return ctx; } };
}

function withMockDocument(fn) {
  const prev = globalThis.document;
  globalThis.document = {
    createElement() { return createMockCanvas(100, 100); }
  };
  try {
    return fn();
  } finally {
    globalThis.document = prev;
  }
}

function makeStroke(id, x0, y0, x1, y1, color = "#111111") {
  return {
    id,
    color,
    outline: new Float32Array([x0, y0, x1, y0, x1, y1, x0, y1]),
    bounds: { left: x0, top: y0, right: x1, bottom: y1 }
  };
}

test("D (P2.2) builds world overview layer, counts its bytes in cap, and blits overview during pan+zoom", () => {
  withMockDocument(() => {
    const canvas = createMockCanvas(1478, 774);
    const ctx = canvas.getContext("2d");
    const strokes = [
      makeStroke(0, -1500, -800, -1400, -700),
      makeStroke(1, 1400, 700, 1500, 800)
    ];
    const scene = { strokes, grid: new SpatialGrid(strokes, 256) };
    const strat = new ProgressiveTileCacheStrategy({
      canvas, ctx, scene, width: 1478, height: 773.75, dpr: 1, maxBytes: 16 * 1024 * 1024
    });

    const v1 = snapViewport(makeViewport(0, 0, 1), 1478, 773.75, 1);
    strat.render(v1, null, [], false);
    assert.ok(strat.overview, "overview bitmap must be built on cold render");
    assert.ok(strat.overview.bytes > 0 && strat.overview.bytes <= 16 * 1024 * 1024 * 0.35, "overview bytes must stay within budget share");
    assert.ok(strat.totalBytes >= strat.overview.bytes, "totalBytes must include overview bytes");

    // Pan+zoom far away to area with no HD tiles: overview must be blitted!
    const vFar = snapViewport(makeViewport(1200, 600, 1.4), 1478, 773.75, 1);
    const blitsBefore = strat.overviewBlits;
    strat.render(vFar, null, [], true);
    assert.equal(strat.overviewBlits, blitsBefore + 1, "gesture preview must blit world overview for 100% spatial coverage");

    // Add dynamic stroke inside overview bounds AND outside overview bounds
    const inside = makeStroke(2, 0, 0, 50, 50, "#e11d48");
    const outside = makeStroke(3, 5000, 5000, 5100, 5100, "#2563eb");
    strat.overview.canvas.ops.length = 0;
    strat.addDynamicStroke(inside, v1);
    assert.ok(strat.overview.canvas.ops.some((op) => op.type === "fill" && op.color === "#e11d48"), "inside dynamic stroke must paint onto overview");
    strat.addDynamicStroke(outside, v1);
    assert.equal(strat.outsideOverviewStrokes.length, 1, "outside dynamic stroke must be tracked for direct rendering");

    strat.dispose();
    assert.equal(strat.overview, null);
    assert.equal(strat.totalBytes, 0);
  });
});
