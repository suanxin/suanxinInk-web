// SPDX-License-Identifier: Apache-2.0

import { GEOMETRY, HISTORY, RENDER } from "../config.js";
import { outlineFromSmoothed, streamlinePoints } from "./geometry.js";

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Deterministic pressure-varying strokes filling the current viewport. */
export function generateSyntheticStrokes(options) {
  const {
    count,
    width,
    height,
    seed = HISTORY.seed,
    strokeWidth = HISTORY.strokeWidth,
    colors = RENDER.syntheticColors
  } = options;
  const safeCount = Math.max(0, Math.floor(count || 0));
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const margin = Math.max(1, Math.min(HISTORY.margin, safeWidth * 0.2, safeHeight * 0.2));
  const random = mulberry32(seed);
  const strokes = [];

  for (let index = 0; index < safeCount; index++) {
    const sampleCount = HISTORY.minSamples + Math.floor(random() * (HISTORY.maxSamples - HISTORY.minSamples + 1));
    const color = colors[index % colors.length];
    let x = margin + random() * Math.max(1, safeWidth - margin * 2);
    let y = margin + random() * Math.max(1, safeHeight - margin * 2);
    let angle = random() * Math.PI * 2;
    const curvature = (random() - 0.5) * 0.42;
    const step = Math.min(safeWidth, safeHeight) * (0.012 + random() * 0.018);
    const phase = random() * Math.PI * 2;
    const basePressure = 0.25 + random() * 0.4;
    const raw = [];

    for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex++) {
      const pressure = clamp(basePressure + Math.sin(sampleIndex * 0.55 + phase) * 0.22 + (random() - 0.5) * 0.10, 0.05, 0.98);
      raw.push({ x, y, pressure });
      angle += curvature * (0.5 + random()) + (random() - 0.5) * 0.10;
      const stepLength = step * (0.55 + random() * 0.5);
      let nextX = x + Math.cos(angle) * stepLength;
      let nextY = y + Math.sin(angle) * stepLength;
      if (nextX < margin || nextX > safeWidth - margin) {
        angle = Math.PI - angle;
        nextX = clamp(nextX, margin, safeWidth - margin);
      }
      if (nextY < margin || nextY > safeHeight - margin) {
        angle = -angle;
        nextY = clamp(nextY, margin, safeHeight - margin);
      }
      x = nextX;
      y = nextY;
    }

    const smoothed = streamlinePoints(raw, GEOMETRY.streamline);
    const outline = outlineFromSmoothed(smoothed, strokeWidth);
    strokes.push({
      id: `synthetic-${seed}-${index}`,
      source: "synthetic",
      color,
      width: strokeWidth,
      outline
    });
  }

  return strokes;
}
