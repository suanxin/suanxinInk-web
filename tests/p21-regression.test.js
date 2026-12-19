// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import { TileCacheStrategy } from "../src/p2/strategies/tile-cache.js";
import { ProgressiveTileCacheStrategy } from "../src/p2/strategies/progressive-tile-cache.js";
import { ScreenBitmapStrategy } from "../src/p2/strategies/screen-bitmap.js";
import { SpatialGrid } from "../src/p2/scene.js";
import { FrameRecorder } from "../src/p2/stats.js";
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
  return {
    width: w,
    height: h,
    ops,
    getContext() { return ctx; }
  };
}

function withMockDocument(fn) {
  const prev = globalThis.document;
  const created = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const c = createMockCanvas(100, 100);
      created.push(c);
      return c;
    }
  };
  try {
    return fn(created);
  } finally {
    globalThis.document = prev;
  }
}

function makeTestStroke(id = 1, color = "#ff0000") {
  return {
    id,
    color,
    outline: new Float32Array([-20, -10, 20, -10, 20, 10, -20, 10]),
    bounds: { left: -20, top: -10, right: 20, bottom: 10 }
  };
}

test("C (TileCacheStrategy) updates all cached zoom levels when adding a dynamic stroke", () => {
  withMockDocument(() => {
    const canvas = createMockCanvas(800, 600);
    const ctx = canvas.getContext("2d");
    const scene = { strokes: [], grid: new SpatialGrid([], 256) };
    const strat = new TileCacheStrategy({ canvas, ctx, scene, width: 800, height: 600, dpr: 1 });
    const v1 = snapViewport(makeViewport(0, 0, 1), 800, 600, 1);
    const v2 = snapViewport(makeViewport(0, 0, 2), 800, 600, 1);

    // Build cache at 1x, then zoom to 2x
    strat.render(v1, null, [], false);
    strat.render(v2, null, [], false);
    const level1 = strat.levels.get(strat.zoomKey(1));
    assert.ok(level1, "1x level must exist");

    // Clear recorded fill ops on 1x tiles
    for (const tile of level1.tiles.values()) tile.canvas.ops.length = 0;

    // Add stroke while at 2x
    const stroke = makeTestStroke(42, "#123456");
    strat.addDynamicStroke(stroke, v2);

    // At least one tile in 1x level must have drawn the new stroke!
    let fillsOn1x = 0;
    for (const tile of level1.tiles.values()) {
      fillsOn1x += tile.canvas.ops.filter((op) => op.type === "fill" && op.color === "#123456").length;
    }
    assert.ok(fillsOn1x > 0, "1x cached tiles must receive the dynamic stroke added at 2x");

    // Also test previewMode: force previewMode=true and add another stroke
    strat.previewMode = true;
    const stroke2 = makeTestStroke(43, "#abcdef");
    strat.addDynamicStroke(stroke2, v2);
    let fillsPreview = 0;
    for (const tile of level1.tiles.values()) {
      fillsPreview += tile.canvas.ops.filter((op) => op.type === "fill" && op.color === "#abcdef").length;
    }
    assert.ok(fillsPreview > 0, "1x cached tiles must still update even when previewMode is true");
    strat.dispose();
  });
});

test("D (ProgressiveTileCacheStrategy) updates all levels, pauses restore while writing, and enforces LRU cap", () => {
  withMockDocument(() => {
    const canvas = createMockCanvas(1024, 512);
    const ctx = canvas.getContext("2d");
    const scene = { strokes: [], grid: new SpatialGrid([], 256) };
    const strat = new ProgressiveTileCacheStrategy({
      canvas, ctx, scene, width: 1024, height: 512, dpr: 1,
      tileCss: 512, tileBudgetIdle: 1, pauseRestoreWhileWriting: true,
      maxBytes: 5 * 1024 * 1024 // ~3-4 tiles cap to force eviction
    });
    const v1 = snapViewport(makeViewport(0, 0, 1), 1024, 512, 1);
    const v2 = snapViewport(makeViewport(0, 0, 2), 1024, 512, 1);

    // Cold render at 1x builds initial tiles
    strat.render(v1, null, [], false);
    const level1 = strat.levels.get(strat.zoomKey(1));
    assert.ok(level1.tiles.size > 0);

    // Gesture zoom to 2x and finish interaction -> progressive queue, NOT all built synchronously
    strat.render(v2, null, [], true);
    const restore = strat.finishInteraction(v2, []);
    assert.equal(restore.rebuilt, true);
    assert.ok(restore.deferredTiles > 0, "restore should defer tiles for progressive build");

    // While actively writing, restore budget is paused (0 tiles created)
    const beforeWriteTiles = strat.tilesCreated;
    strat.render(v2, { color: "#000", width: 2, outline: [], smoothed: [] }, [], false);
    assert.equal(strat.tilesCreated, beforeWriteTiles, "writing should pause progressive tile creation");

    // When idle, 1 tile is created per frame
    strat.render(v2, null, [], false);
    assert.equal(strat.tilesCreated, beforeWriteTiles + 1, "idle frame should build 1 budgeted tile");

    // Cache byte cap must never be exceeded after eviction
    strat.flushPending(v2, []);
    assert.ok(strat.totalBytes <= strat.maxBytes, `cacheBytes ${strat.totalBytes} must be <= ${strat.maxBytes}`);
    assert.ok(strat.evictions > 0, "evictions must have triggered under tight cap");
    strat.dispose();
  });
});

test("B (ScreenBitmapStrategy) marks cache dirty when dynamic stroke cannot apply directly", () => {
  withMockDocument(() => {
    const canvas = createMockCanvas(800, 600);
    const ctx = canvas.getContext("2d");
    const scene = { strokes: [], grid: new SpatialGrid([], 256) };
    const strat = new ScreenBitmapStrategy({ canvas, ctx, scene, width: 800, height: 600, dpr: 1 });
    const v1 = snapViewport(makeViewport(0, 0, 1), 800, 600, 1);
    const v2 = snapViewport(makeViewport(0, 0, 2), 800, 600, 1);

    strat.render(v1, null, [], false);
    assert.equal(strat.dirty, false);
    strat.addDynamicStroke(makeTestStroke(1), v2);
    assert.equal(strat.dirty, true, "mismatched viewport stroke must mark B dirty");

    const rebuildsBefore = strat.fullRebuilds;
    strat.finishInteraction(v2, [makeTestStroke(1)]);
    assert.equal(strat.fullRebuilds, rebuildsBefore + 1);
    assert.equal(strat.dirty, false);
    strat.dispose();
  });
});

test("FrameRecorder pairs dt with previous frame's work and excludes flush from drawSamples", () => {
  const rec = new FrameRecorder({ refreshMs: 16.67, longFrameFactor: 1.5 });
  rec.begin(0, "visible");
  rec.noteFrame(0, { drawMs: 5, hasInput: true, inputWorkMs: 1, hasGeometry: true, geometryMs: 2 });
  const f1 = rec.noteFrame(17, { drawMs: 100, hasInput: true, inputWorkMs: 3, hasGeometry: true, geometryMs: 4 });
  const f2 = rec.noteFrame(120, { drawMs: 2, hasInput: true, inputWorkMs: 0.5, hasGeometry: true, geometryMs: 0.5 });
  const fFlush = rec.noteFrame(137, { isFlush: true });
  rec.finish(137);

  assert.equal(f1.dt, 17);
  assert.equal(f1.prevDrawMs, 5, "first interval was caused by frame 0's drawMs=5");
  assert.equal(f1.drawMs, 100, "current frame drawMs is recorded separately");

  assert.equal(f2.dt, 103);
  assert.equal(f2.prevDrawMs, 100, "103ms stall was caused by frame 1's drawMs=100");

  assert.equal(fFlush.isFlush, true);
  assert.equal(fFlush.prevDrawMs, 2);
  assert.equal(rec.drawSamples.length, 3, "flush frame must not pollute drawSamples");
});
