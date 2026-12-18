// SPDX-License-Identifier: Apache-2.0

import { mulberry32 } from "../core/stress.js";
import { P2 } from "./config.js";

function clampPressure(value) {
  return Math.min(1, Math.max(0.05, value));
}

/** Turn a slice of the read-only P1 pen export into a centered world-space input script. */
export function buildFixtureScript(fixture, options = {}) {
  const { firstN = 12, width = P2.canvasWidth, height = P2.canvasHeight } = options;
  const source = (fixture.strokes || fixture.recordedStrokes || []).slice(0, firstN);
  if (!source.length) throw new Error("fixture has no strokes");
  const base = source[0].startT || 0;
  const strokes = source.map((stroke, index) => ({
    id: index,
    pointerType: stroke.pointerType || "pen",
    color: stroke.color || P2.colors[0],
    width: stroke.width || P2.strokeWidth,
    startT: (stroke.startT || 0) - base,
    duration: stroke.duration || stroke.samples[stroke.samples.length - 1].t,
    samples: stroke.samples.map((sample) => ({
      t: sample.t,
      x: sample.x - width / 2,
      y: sample.y - height / 2,
      pressure: sample.pressure
    }))
  }));
  const durationMs = Math.max(...strokes.map((stroke) => stroke.startT + stroke.duration));
  return { name: "real-pen-first-" + strokes.length, strokes, durationMs, source: "P1 124-pen export, read-only fixture" };
}

export function buildShortScript(options = {}) {
  const { width = P2.canvasWidth, height = P2.canvasHeight, seed = 20261218, count = 40 } = options;
  const random = mulberry32(seed);
  const strokes = [];
  for (let index = 0; index < count; index++) {
    const angle = random() * Math.PI * 2;
    const cx = Math.sin(index * 0.63) * width * 0.27;
    const cy = Math.cos(index * 0.47) * height * 0.22;
    const length = 18 + random() * 30;
    const duration = 32 + random() * 28;
    const samples = [];
    for (let sampleIndex = 0; sampleIndex < 4; sampleIndex++) {
      const p = sampleIndex / 3;
      samples.push({
        t: duration * p,
        x: cx + Math.cos(angle) * length * (p - 0.5) + Math.sin(p * Math.PI) * 5,
        y: cy + Math.sin(angle) * length * (p - 0.5),
        pressure: clampPressure(0.28 + random() * 0.4 + Math.sin(p * Math.PI) * 0.12)
      });
    }
    strokes.push({
      id: index,
      pointerType: "pen",
      color: P2.colors[index % P2.colors.length],
      width: P2.strokeWidth,
      startT: index * 70,
      duration,
      samples
    });
  }
  return { name: "short-strokes-40", strokes, durationMs: strokes[strokes.length - 1].startT + strokes[strokes.length - 1].duration };
}

export function buildLongScript(options = {}) {
  const { width = P2.canvasWidth, height = P2.canvasHeight, count = 1600, durationMs = 4800 } = options;
  const samples = [];
  for (let index = 0; index < count; index++) {
    const progress = index / (count - 1);
    const theta = progress * Math.PI * 4;
    samples.push({
      t: progress * durationMs,
      x: Math.sin(theta * 0.7) * width * 0.30 + Math.sin(theta * 1.9 + 0.5) * width * 0.05,
      y: Math.sin(theta * 1.1 + 0.4) * height * 0.28,
      pressure: clampPressure(0.38 + 0.24 * Math.sin(theta * 1.4))
    });
  }
  return {
    name: "long-single-stroke-" + count,
    strokes: [{ id: 0, pointerType: "pen", color: P2.colors[0], width: P2.strokeWidth, startT: 0, duration: durationMs, samples }],
    durationMs
  };
}
