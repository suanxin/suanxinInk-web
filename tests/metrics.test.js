// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import { MetricBuffer, histogram, quantile, summarize } from "../src/core/metrics.js";

test("quantiles and summaries interpolate and sort correctly", () => {
  const values = Array.from({ length: 100 }, (_, index) => index);
  const result = summarize(values);
  assert.equal(result.count, 100);
  assert.equal(result.min, 0);
  assert.equal(result.max, 99);
  assert.ok(Math.abs(result.p50 - 49.5) < 1e-9);
  assert.ok(Math.abs(result.p95 - 94.05) < 1e-9);
  assert.ok(Math.abs(result.p99 - 98.01) < 1e-9);
  assert.equal(quantile([7], 0.99), 7);
  assert.deepEqual(summarize([]), { count: 0, min: null, max: null, mean: null, p50: null, p95: null, p99: null });
});

test("MetricBuffer keeps a bounded rolling window while retaining its total", () => {
  const buffer = new MetricBuffer(3);
  for (const value of [1, 2, 3, 4, 5]) buffer.add(value);
  assert.deepEqual(buffer.toArray(), [3, 4, 5]);
  assert.deepEqual(buffer.recent(2), [4, 5]);
  assert.deepEqual(buffer.recent(10), [3, 4, 5]);
  assert.equal(buffer.total, 5);
  assert.equal(buffer.summary().p50, 4);
  buffer.add(NaN);
  buffer.add(Infinity);
  assert.equal(buffer.total, 5);
  buffer.clear();
  assert.equal(buffer.total, 0);
  assert.deepEqual(buffer.toArray(), []);
});

test("histogram counts all values and handles a constant series", () => {
  const result = histogram([1, 2, 3, 4, 5], 2);
  assert.deepEqual(result.counts, [2, 3]);
  const constant = histogram([4, 4, 4], 5);
  assert.equal(constant.counts.reduce((sum, count) => sum + count, 0), 3);
  assert.equal(histogram([], 5).counts.length, 0);
});
