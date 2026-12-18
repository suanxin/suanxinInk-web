// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import { generateSyntheticStrokes, mulberry32 } from "../src/core/stress.js";
import { buildReplayPlan } from "../src/core/timeline.js";

function fingerprint(strokes) {
  let hash = 2166136261;
  for (const stroke of strokes) {
    for (const point of stroke.outline) {
      for (const value of [point.x, point.y, stroke.width, stroke.color.length]) {
        const quantized = Math.round(value * 1000) | 0;
        hash ^= quantized;
        hash = Math.imul(hash, 16777619);
      }
    }
  }
  return hash >>> 0;
}

test("synthetic history is deterministic for a fixed seed and viewport", () => {
  const options = { count: 25, width: 900, height: 600, seed: 20261218 };
  const first = generateSyntheticStrokes(options);
  const second = generateSyntheticStrokes(options);
  assert.equal(first.length, 25);
  assert.equal(fingerprint(first), fingerprint(second));
  assert.ok(first.every((stroke) => stroke.outline.length > 8));
  const differentSeed = generateSyntheticStrokes({ ...options, seed: 7 });
  assert.notEqual(fingerprint(first), fingerprint(differentSeed));
});

test("synthetic strokes stay inside the viewport and honour count", () => {
  const strokes = generateSyntheticStrokes({ count: 12, width: 800, height: 500 });
  assert.equal(strokes.length, 12);
  for (const stroke of strokes) {
    for (const point of stroke.outline) {
      assert.ok(point.x >= 0 && point.x <= 800, `x out of range: ${point.x}`);
      assert.ok(point.y >= 0 && point.y <= 500, `y out of range: ${point.y}`);
    }
  }
  assert.equal(generateSyntheticStrokes({ count: 0, width: 800, height: 500 }).length, 0);
});

test("replay plan preserves start gaps and sample durations", () => {
  const plan = buildReplayPlan([
    { startT: 0, samples: [{ t: 0 }, { t: 100 }] },
    { startT: 250, samples: [{ t: 0 }, { t: 40 }] }
  ]);
  assert.equal(plan.items.length, 2);
  assert.equal(plan.items[0].scheduleStart, 0);
  assert.equal(plan.items[0].duration, 100);
  assert.equal(plan.items[1].scheduleStart, 250);
  assert.equal(plan.items[1].scheduleEnd, 290);
  assert.equal(plan.duration, 290);
  assert.deepEqual(buildReplayPlan([]), { items: [], duration: 0 });
});

test("mulberry32 stays inside [0, 1)", () => {
  const random = mulberry32(1234);
  for (let index = 0; index < 1000; index++) {
    const value = random();
    assert.ok(value >= 0 && value < 1);
  }
});
