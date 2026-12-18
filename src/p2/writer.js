// SPDX-License-Identifier: Apache-2.0

import { LiveFreehandStroke } from "../core/geometry.js";
import { boundsFromFlat } from "./scene.js";

function flatOutline(outline) {
  const flat = new Float32Array(outline.length * 2);
  for (let index = 0; index < outline.length; index++) {
    flat[index * 2] = outline[index].x;
    flat[index * 2 + 1] = outline[index].y;
  }
  return flat;
}

/** Replays a fixed raw-sample script through the same causal geometry used by P1. */
export class ActiveWriter {
  constructor(script, width, height) {
    this.script = script;
    this.width = width;
    this.height = height;
    this.nextStroke = 0;
    this.active = null;
    this.dynamicStrokes = [];
    this.lastCommitted = [];
    this.activeVisual = null;
    this.lastInputWorkMs = 0;
    this.lastGeometryMs = 0;
    this.inputCalls = 0;
    this.samplesFed = 0;
    this.strokesCompleted = 0;
  }

  beginStroke(stroke) {
    const live = new LiveFreehandStroke();
    const startedAt = performance.now();
    live.begin(stroke.samples[0], stroke.width);
    const inputWork = performance.now() - startedAt;
    this.inputCalls += 1;
    this.samplesFed += 1;
    this.active = {
      meta: stroke,
      live,
      nextSample: 1,
      startT: stroke.startT,
      duration: stroke.duration
    };
    return inputWork;
  }

  commitActive() {
    const active = this.active;
    const startedAt = performance.now();
    const outlineObjects = active.live.buildOutline(active.meta.width);
    const outline = flatOutline(outlineObjects);
    const stroke = {
      id: this.script.strokes.length + this.strokesCompleted,
      color: active.meta.color,
      width: active.meta.width,
      outline,
      bounds: boundsFromFlat(outline),
      pointCount: outlineObjects.length
    };
    const geometryMs = performance.now() - startedAt;
    this.dynamicStrokes.push(stroke);
    this.lastCommitted.push(stroke);
    this.strokesCompleted += 1;
    this.active = null;
    return geometryMs;
  }

  /** Advance to scenario elapsed milliseconds and return the current active ink visual. */
  advance(elapsed) {
    let inputWorkMs = 0;
    let geometryMs = 0;
    this.lastCommitted = [];
    const epsilon = 1e-7;
    for (;;) {
      if (!this.active) {
        const next = this.script.strokes[this.nextStroke];
        if (!next || elapsed + epsilon < next.startT) break;
        inputWorkMs += this.beginStroke(next);
        this.nextStroke += 1;
      }
      const active = this.active;
      const localElapsed = elapsed - active.startT;
      while (active.nextSample < active.meta.samples.length && active.meta.samples[active.nextSample].t <= localElapsed + epsilon) {
        const sample = active.meta.samples[active.nextSample];
        const startedAt = performance.now();
        active.live.pushSample(sample);
        inputWorkMs += performance.now() - startedAt;
        active.nextSample += 1;
        this.inputCalls += 1;
        this.samplesFed += 1;
      }
      if (localElapsed + epsilon >= active.duration || active.nextSample >= active.meta.samples.length) {
        geometryMs += this.commitActive();
        continue;
      }
      break;
    }
    if (this.active) {
      const startedAt = performance.now();
      const smoothed = this.active.live.buildSmoothed();
      const outline = this.active.live.buildOutline(this.active.meta.width);
      geometryMs += performance.now() - startedAt;
      this.activeVisual = {
        outline,
        smoothed,
        color: this.active.meta.color,
        width: this.active.meta.width
      };
    } else {
      this.activeVisual = null;
    }
    this.lastInputWorkMs = inputWorkMs;
    this.lastGeometryMs = geometryMs;
    return this.activeVisual;
  }
}
