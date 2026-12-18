// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import { LiveFreehandStroke, outlineFromSmoothed, streamlinePoints, strokeRadius } from "../src/core/geometry.js";

function assertPointClose(actual, expected, label) {
  assert.ok(Number.isFinite(actual.x) && Number.isFinite(actual.y), `${label}: non-finite point`);
  assert.ok(Math.abs(actual.x - expected.x) <= 1e-5, `${label}: x ${actual.x} != ${expected.x}`);
  assert.ok(Math.abs(actual.y - expected.y) <= 1e-5, `${label}: y ${actual.y} != ${expected.y}`);
  assert.ok(Math.abs(actual.pressure - expected.pressure) <= 1e-5, `${label}: pressure ${actual.pressure} != ${expected.pressure}`);
}

function assertListClose(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label}: length ${actual.length} != ${expected.length}`);
  for (let index = 0; index < actual.length; index++) {
    assertPointClose(actual[index], expected[index], `${label}[${index}]`);
  }
}

function makeMixedStroke() {
  const raw = [];
  for (let index = 0; index < 160; index++) {
    const t = index / 159;
    let x; let y;
    if (index % 25 === 0) {
      x = 120 + index * 3;
      y = 120 + (index % 50 === 0 ? 90 : -90);
    } else {
      x = 100 + t * 500 + Math.sin(t * 14) * 40;
      y = 250 + Math.cos(t * 21) * 80;
    }
    const pressure = Math.min(1, Math.max(0.05, 0.05 + 0.95 * Math.abs(Math.sin(index * 0.37))));
    raw.push({ x, y, pressure });
  }
  return raw;
}

const WIDTH = 5.5;

test("live smoothing and outline match the offline pipeline at every batch boundary", () => {
  const raw = makeMixedStroke();
  for (const batch of [1, 3, 7, 16, 64, 128]) {
    const live = new LiveFreehandStroke();
    live.begin(raw[0], WIDTH);
    let cursor = 1;
    while (cursor < raw.length) {
      const end = Math.min(cursor + batch, raw.length);
      for (let index = cursor; index < end; index++) live.pushSample(raw[index]);
      cursor = end;
      const expectedSmoothed = streamlinePoints(raw.slice(0, cursor));
      const actualSmoothed = live.buildSmoothed();
      assertListClose(actualSmoothed, expectedSmoothed, `smoothed batch ${batch} n=${cursor}`);
      const expectedOutline = outlineFromSmoothed(expectedSmoothed, WIDTH);
      const actualOutline = live.buildOutline(WIDTH);
      assertListClose(actualOutline, expectedOutline, `outline batch ${batch} n=${cursor}`);
    }
  }
});

test("a single sample is a dot; two samples create a closed outline", () => {
  const live = new LiveFreehandStroke();
  live.begin({ x: 10, y: 12, pressure: 0.5 }, WIDTH);
  assert.deepEqual(live.buildOutline(WIDTH), []);
  assert.equal(live.buildSmoothed().length, 1);
  live.pushSample({ x: 40, y: 20, pressure: 0.8 });
  assert.equal(live.buildSmoothed().length, 2);
  const outline = live.buildOutline(WIDTH);
  const expected = outlineFromSmoothed(live.buildSmoothed(), WIDTH);
  assertListClose(outline, expected, "two-point outline");
  assert.ok(outline.length > 8);
});

test("same smoothed points are left untouched when pressure is constant and width is fixed", () => {
  const raw = Array.from({ length: 30 }, (_, index) => ({ x: index * 8, y: Math.sin(index) * 18 + 100, pressure: 0.6 }));
  const smoothed = streamlinePoints(raw);
  const firstOutline = outlineFromSmoothed(smoothed, WIDTH);
  const secondOutline = outlineFromSmoothed(smoothed, WIDTH);
  assertListClose(firstOutline, secondOutline, "repeat outline");
});

test("strokeRadius applies the configured pressure response and clamps", () => {
  const width = 10;
  assert.ok(Math.abs(strokeRadius(0, width) - width * 0.5 * (0.28 + 0.95 * 0.05)) <= 1e-6);
  assert.ok(Math.abs(strokeRadius(1, width) - width * 0.5 * (0.28 + 0.95)) <= 1e-6);
  assert.ok(Math.abs(strokeRadius(0.5, width) - width * 0.5 * (0.28 + 0.95 * 0.5)) <= 1e-6);
});
