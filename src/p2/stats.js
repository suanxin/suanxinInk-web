// SPDX-License-Identifier: Apache-2.0

import { summarize } from "../core/metrics.js";

/** Records every rAF interval during a scenario; no gap is discarded. */
export class FrameRecorder {
  constructor(options = {}) {
    this.refreshMs = options.refreshMs || 1000 / 60;
    this.longFrameFactor = options.longFrameFactor || 1.5;
    this.stallThresholdMs = options.stallThresholdMs || 1000;
    this.longThresholdMs = this.refreshMs * this.longFrameFactor;
    this.frames = [];
    this.drawSamples = [];
    this.inputWorkSamples = [];
    this.geometrySamples = [];
    this.telemetrySamples = [];
    this.visibilityState = "visible";
    this.hiddenSinceLastFrame = false;
    this.startedAt = 0;
    this.endedAt = 0;
    this.firstFrameTime = null;
    this.lastFrameTime = null;
  }

  begin(now, visibilityState = "visible") {
    this.startedAt = now;
    this.endedAt = now;
    this.firstFrameTime = null;
    this.lastFrameTime = null;
    this.frames.length = 0;
    this.drawSamples.length = 0;
    this.inputWorkSamples.length = 0;
    this.geometrySamples.length = 0;
    this.telemetrySamples.length = 0;
    this.visibilityState = visibilityState;
    this.hiddenSinceLastFrame = visibilityState === "hidden";
  }

  noteVisibility(visibilityState) {
    this.visibilityState = visibilityState;
    if (visibilityState === "hidden") this.hiddenSinceLastFrame = true;
  }

  noteFrame(now, sample = {}) {
    const drawMs = Number.isFinite(sample.drawMs) ? sample.drawMs : 0;
    const inputWorkMs = Number.isFinite(sample.inputWorkMs) ? sample.inputWorkMs : 0;
    const geometryMs = Number.isFinite(sample.geometryMs) ? sample.geometryMs : 0;
    const telemetryMs = Number.isFinite(sample.telemetryMs) ? sample.telemetryMs : 0;
    this.drawSamples.push(drawMs);
    if (sample.hasInput) this.inputWorkSamples.push(inputWorkMs);
    if (sample.hasGeometry) this.geometrySamples.push(geometryMs);
    if (telemetryMs > 0) this.telemetrySamples.push(telemetryMs);
    if (this.lastFrameTime === null) {
      this.lastFrameTime = now;
      this.firstFrameTime = now;
      return null;
    }
    const dt = Math.max(0, now - this.lastFrameTime);
    const intervalStart = this.lastFrameTime;
    this.lastFrameTime = now;
    let category = "normal";
    if (this.hiddenSinceLastFrame || this.visibilityState === "hidden") category = "background";
    else if (dt >= this.stallThresholdMs) category = "visible-stall";
    else if (dt > this.longThresholdMs) category = "long";
    const frame = {
      t: intervalStart,
      dt,
      category,
      drawMs,
      inputWorkMs: sample.hasInput ? inputWorkMs : null,
      geometryMs: sample.hasGeometry ? geometryMs : null
    };
    this.frames.push(frame);
    this.hiddenSinceLastFrame = false;
    return frame;
  }

  finish(now = performance.now()) {
    this.endedAt = now;
  }

  summary() {
    const frames = this.frames;
    const nonBackground = frames.filter((frame) => frame.category !== "background");
    const background = frames.filter((frame) => frame.category === "background");
    const intervals = nonBackground.map((frame) => frame.dt);
    const allIntervals = frames.map((frame) => frame.dt);
    const longFrames = nonBackground.filter((frame) => frame.dt > this.longThresholdMs).length;
    let longRun = 0;
    let maxLongRun = 0;
    let longRuns = 0;
    for (const frame of frames) {
      if (frame.category === "background") {
        longRun = 0;
        continue;
      }
      if (frame.dt > this.longThresholdMs) {
        if (longRun === 0) longRuns += 1;
        longRun += 1;
        if (longRun > maxLongRun) maxLongRun = longRun;
      } else {
        longRun = 0;
      }
    }
    const outliers = nonBackground
      .slice()
      .sort((a, b) => b.dt - a.dt)
      .slice(0, 30)
      .map((frame) => ({ ...frame }));
    return {
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      durationMs: this.endedAt - this.startedAt,
      refreshMs: this.refreshMs,
      longFrameThresholdMs: this.longThresholdMs,
      frameCount: frames.length,
      frameSummary: summarize(intervals),
      allFrameSummary: summarize(allIntervals),
      drawSummary: summarize(this.drawSamples),
      inputWorkSummary: summarize(this.inputWorkSamples),
      geometrySummary: summarize(this.geometrySamples),
      telemetrySummary: summarize(this.telemetrySamples),
      longFrames,
      longFrameRatio: intervals.length ? longFrames / intervals.length : 0,
      longRuns,
      maxConsecutiveLongFrames: maxLongRun,
      visibleStallFrames: nonBackground.filter((frame) => frame.category === "visible-stall").length,
      backgroundPauseFrames: background.length,
      maxBackgroundPauseMs: background.length ? Math.max(...background.map((frame) => frame.dt)) : 0,
      maxNonBackgroundMs: intervals.length ? Math.max(...intervals) : 0,
      outliers
    };
  }
}
