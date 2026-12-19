// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeUrlKey } from "../src/p3/url-router.js";
import {
  computeStrokeBBox,
  getBandRect,
  getStrokeBandRange,
  hitTestStroke,
  hitTestStrokesBySegment
} from "../src/p3/band-model.js";
import { createMemoryStorage, createUrlStateController } from "../src/p3/storage.js";

test("normalizeUrlKey ignores normal hash anchors, trims trailing slash, keeps query params", () => {
  assert.equal(
    normalizeUrlKey("https://suanxin.xyz/problem/1001/#hint"),
    "https://suanxin.xyz/problem/1001"
  );
  assert.equal(
    normalizeUrlKey("https://suanxin.xyz/problem/1001?tab=code#line12"),
    "https://suanxin.xyz/problem/1001?tab=code"
  );
  assert.equal(
    normalizeUrlKey("https://suanxin.xyz/"),
    "https://suanxin.xyz/"
  );
  assert.equal(
    normalizeUrlKey("https://suanxin.xyz/#/problem/1001"),
    "https://suanxin.xyz/#/problem/1001"
  );
  assert.equal(
    normalizeUrlKey("https://suanxin.xyz/#/problem/1001", { preserveHashRoute: false }),
    "https://suanxin.xyz/"
  );
});

test("band range computation accurately captures single-band and cross-band strokes", () => {
  const singleBBox = computeStrokeBBox(
    [{ x: 10, y: 100 }, { x: 200, y: 500 }],
    4
  );
  const singleRange = getStrokeBandRange(singleBBox, 1024, 15);
  assert.deepEqual(singleRange.indices, [0]);

  const crossBBox = computeStrokeBBox(
    [{ x: 40, y: 980 }, { x: 80, y: 1080 }, { x: 120, y: 2100 }],
    4
  );
  const crossRange = getStrokeBandRange(crossBBox, 1024, 15);
  assert.deepEqual(crossRange.indices, [0, 1, 2]);

  const tailRect = getBandRect(12, 1024, 12500);
  assert.equal(tailRect.top, 12288);
  assert.equal(tailRect.height, 212);
});

test("whole-stroke eraser hit testing rejects misses, hits segments, and prevents fast-swipe tunneling", () => {
  const strokeA = {
    id: "a",
    width: 4,
    points: [{ x: 100, y: 100 }, { x: 100, y: 300 }]
  };
  strokeA.bbox = computeStrokeBBox(strokeA.points, 2);

  const dotStroke = {
    id: "dot",
    width: 6,
    points: [{ x: 250, y: 250 }]
  };
  dotStroke.bbox = computeStrokeBBox(dotStroke.points, 3);

  assert.equal(hitTestStroke(strokeA, 50, 200, 10), false);
  assert.equal(hitTestStroke(strokeA, 108, 200, 10), true);
  assert.equal(hitTestStroke(dotStroke, 255, 250, 8), true);

  // Fast horizontal swipe across vertical strokeA from x=20 to x=180
  const hits = hitTestStrokesBySegment([strokeA, dotStroke], 20, 200, 180, 200, 10);
  assert.deepEqual(hits, ["a"]);
});

test("createUrlStateController persists by normalized URL and honors whiteboard lock", async () => {
  const storage = createMemoryStorage();
  const ctrl = createUrlStateController({
    storage,
    initialUrl: "https://suanxin.xyz/p3.html?problem=1001"
  });
  await ctrl.loadCurrent();

  ctrl.setWebStrokes([{ id: "w1", points: [{ x: 1, y: 1 }] }]);
  ctrl.setWhiteboardStrokes([{ id: "b1", points: [{ x: 2, y: 2 }] }]);
  await ctrl.persistCurrent();

  // Switching to #hint anchor on same URL should be a no-op
  const anchorRes = await ctrl.switchUrl("https://suanxin.xyz/p3.html?problem=1001#hint");
  assert.equal(anchorRes.switched, false);
  assert.equal(anchorRes.snapshot.webStrokes.length, 1);

  // Switching to problem=1002 without lock switches both web and whiteboard
  const p2Res = await ctrl.switchUrl("https://suanxin.xyz/p3.html?problem=1002");
  assert.equal(p2Res.switched, true);
  assert.equal(p2Res.snapshot.webStrokes.length, 0);
  assert.equal(p2Res.snapshot.whiteboardStrokes.length, 0);

  // Add strokes on 1002
  ctrl.setWebStrokes([{ id: "w2", points: [{ x: 10, y: 10 }] }]);
  ctrl.setWhiteboardStrokes([{ id: "b2", points: [{ x: 20, y: 20 }] }]);
  await ctrl.persistCurrent();

  // Enable whiteboard lock, then switch back to 1001: web strokes restore 1001, whiteboard keeps 1002!
  ctrl.setWhiteboardLocked(true);
  const backRes = await ctrl.switchUrl("https://suanxin.xyz/p3.html?problem=1001");
  assert.equal(backRes.switched, true);
  assert.deepEqual(backRes.snapshot.webStrokes.map((s) => s.id), ["w1"]);
  assert.deepEqual(backRes.snapshot.whiteboardStrokes.map((s) => s.id), ["b2"]);
  assert.equal(backRes.snapshot.whiteboardOwnerKey, "https://suanxin.xyz/p3.html?problem=1002");

  // Unlock and switch to ?problem=1001&tab=code: distinct key
  ctrl.setWhiteboardLocked(false);
  const codeTabRes = await ctrl.switchUrl("https://suanxin.xyz/p3.html?problem=1001&tab=code");
  assert.equal(codeTabRes.switched, true);
  assert.equal(codeTabRes.snapshot.webStrokes.length, 0);
  assert.equal(codeTabRes.snapshot.whiteboardStrokes.length, 0);
});
