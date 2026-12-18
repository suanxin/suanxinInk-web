// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import { makeViewport, visibleWorldRect, screenToWorld, worldToScreen, mapViewportRect, subtractRect, intersectRect } from "../src/p2/viewport.js";
import { FrameRecorder } from "../src/p2/stats.js";
import { buildScene, buildSceneChunked, SpatialGrid, boundsIntersect } from "../src/p2/scene.js";
import { buildShortScript, buildLongScript, buildFixtureScript } from "../src/p2/scripts.js";

test("P2 viewport transforms and rect helpers are consistent", () => {
  const viewport = makeViewport(10, 20, 2);
  const rect = visibleWorldRect(viewport, 200, 100);
  assert.deepEqual(rect, { left: -40, top: -5, right: 60, bottom: 45 });
  const screen = worldToScreen(10, 20, viewport, 200, 100);
  assert.deepEqual(screen, { x: 100, y: 50 });
  assert.deepEqual(screenToWorld(100, 50, viewport, 200, 100), { x: 10, y: 20 });
  const mapped = mapViewportRect(makeViewport(0, 0, 1), makeViewport(50, 0, 1), 200, 100);
  assert.deepEqual(mapped, { left: -50, top: 0, right: 150, bottom: 100 });
  const view = { left: 0, top: 0, right: 200, bottom: 100 };
  const covered = { left: 50, top: 20, right: 150, bottom: 80 };
  assert.deepEqual(intersectRect(view, covered), covered);
  const strips = subtractRect(view, covered);
  assert.equal(strips.length, 4);
  const area = strips.reduce((sum, r) => sum + (r.right - r.left) * (r.bottom - r.top), 0);
  assert.equal(area, 200 * 100 - 100 * 60);
  assert.deepEqual(subtractRect(view, { left: -10, top: -10, right: 300, bottom: 300 }), []);
});

test("FrameRecorder retains all gaps and separates visible stalls from background pauses", () => {
  const recorder = new FrameRecorder({ refreshMs: 16.7, longFrameFactor: 1.5, stallThresholdMs: 1000 });
  recorder.begin(0, "visible");
  recorder.noteFrame(0, { drawMs: 1 });
  recorder.noteFrame(16, { drawMs: 1 });
  recorder.noteFrame(33, { drawMs: 1 });
  recorder.noteFrame(66, { drawMs: 1 });
  recorder.noteVisibility("hidden");
  recorder.noteFrame(2000, { drawMs: 1 });
  recorder.noteVisibility("visible");
  recorder.noteFrame(2016, { drawMs: 1 });
  recorder.noteFrame(3500, { drawMs: 1 });
  recorder.finish(3500);
  const summary = recorder.summary();
  assert.equal(recorder.frames.length, 6);
  assert.equal(summary.frameCount, 6);
  assert.equal(summary.backgroundPauseFrames, 1);
  assert.equal(summary.maxBackgroundPauseMs, 1934);
  assert.equal(summary.visibleStallFrames, 1);
  assert.equal(summary.longFrames, 2);
  assert.equal(summary.frameSummary.count, 5);
  assert.equal(summary.outliers[0].dt, 1484);
  assert.equal(summary.outliers[0].category, "visible-stall");
  assert.equal(summary.drawSummary.count, 7);
  assert.equal(summary.frameSummary.max, 1484);
});

test("FrameRecorder counts consecutive long frames without dropping large gaps", () => {
  const recorder = new FrameRecorder({ refreshMs: 16.7 });
  recorder.begin(0);
  recorder.noteFrame(0);
  recorder.noteFrame(16);
  recorder.noteFrame(60);
  recorder.noteFrame(110);
  recorder.noteFrame(126);
  recorder.noteFrame(170);
  recorder.noteFrame(5000);
  recorder.finish(5000);
  const summary = recorder.summary();
  assert.equal(summary.longFrames, 4);
  assert.equal(summary.longRuns, 2);
  assert.equal(summary.maxConsecutiveLongFrames, 2);
  assert.equal(summary.visibleStallFrames, 1);
  assert.equal(summary.maxNonBackgroundMs, 4830);
});

test("P2 scene is deterministic, bounded, and grid queries match brute force", () => {
  const options = { count: 80, distribution: "dense", seed: 7, width: 600, height: 400 };
  const first = buildScene(options);
  const second = buildScene(options);
  assert.equal(first.strokes.length, 80);
  assert.deepEqual(Array.from(first.strokes[12].outline), Array.from(second.strokes[12].outline));
  const view = { left: -100, top: -80, right: 120, bottom: 90 };
  for (const stroke of first.strokes) {
    assert.ok(stroke.bounds.left <= stroke.bounds.right);
    assert.ok(stroke.bounds.top <= stroke.bounds.bottom);
  }
  const grid = new SpatialGrid(first.strokes, 64);
  const queried = grid.query(view);
  const brute = first.strokes.filter((stroke) => boundsIntersect(stroke.bounds, view)).map((stroke) => stroke.id);
  assert.deepEqual(queried, brute);
  assert.deepEqual(queried, queried.slice().sort((a, b) => a - b));
  const none = grid.query({ left: 10000, top: 10000, right: 10001, bottom: 10001 });
  assert.deepEqual(none, []);
});

test("chunked scene generation is byte-identical to synchronous generation", async () => {
  const options = { count: 64, distribution: "localized", seed: 99, width: 600, height: 400 };
  const sync = buildScene(options);
  const chunked = await buildSceneChunked(options, { chunkSize: 7, yieldFn: async () => {} });
  assert.equal(chunked.strokes.length, 64);
  for (let index = 0; index < 64; index++) assert.deepEqual(Array.from(chunked.strokes[index].outline), Array.from(sync.strokes[index].outline));
  assert.equal(chunked.chunkCount, 10);
  assert.ok(chunked.maxChunkMs >= 0);
});

test("P2 input scripts are deterministic and stay in world bounds", () => {
  const short = buildShortScript({ width: 600, height: 400, count: 12 });
  assert.equal(short.strokes.length, 12);
  assert.ok(short.durationMs > 0);
  for (const stroke of short.strokes) {
    for (const sample of stroke.samples) {
      assert.ok(sample.x >= -300 && sample.x <= 300);
      assert.ok(sample.y >= -200 && sample.y <= 200);
      assert.ok(sample.pressure >= 0 && sample.pressure <= 1);
    }
  }
  const long = buildLongScript({ width: 600, height: 400, count: 100 });
  assert.equal(long.strokes[0].samples.length, 100);
  assert.ok(long.durationMs > 0);
  const fixture = buildFixtureScript({ strokes: short.strokes }, { firstN: 3, width: 600, height: 400 });
  assert.equal(fixture.strokes.length, 3);
  assert.equal(fixture.strokes[0].startT, 0);
});