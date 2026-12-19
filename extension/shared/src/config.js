// SPDX-License-Identifier: Apache-2.0

export const GEOMETRY = Object.freeze({
  streamline: 0.45,
  minPull: 0.2,
  maxPull: 0.95,
  minRawSpacingSq: 1.0,
  minStableSpacingSq: 0.25,
  minTailSq: 0.01,
  minPressure: 0.05,
  radiusBase: 0.28,
  radiusPressureGain: 0.95,
  epsilon: 1e-5
});

export const RENDER = Object.freeze({
  strokeColor: "#18232b",
  strokeWidth: 4.25,
  minStrokeWidth: 1,
  maxStrokeWidth: 14,
  widthStep: 0.25,
  maxDpr: 2,
  useDesynchronized: true,
  paperColor: "#f7f4ec",
  gridColor: "rgba(36, 48, 58, 0.10)",
  gridSpacing: 26,
  gridDotRadius: 0.78,
  syntheticColors: ["#26323b", "#2e4e64", "#7a392d", "#3f5c48", "#5c4d70"]
});

export const HISTORY = Object.freeze({
  counts: [0, 250, 1000, 5000],
  defaultCount: 0,
  seed: 20261218,
  minSamples: 10,
  maxSamples: 26,
  margin: 32,
  strokeWidth: 4.25
});

export const REPLAY = Object.freeze({
  speed: 1
});

export const METRICS = Object.freeze({
  capacity: 20000,
  histogramBins: 20
});

export const APP = Object.freeze({
  name: "Suanxin Ink Web",
  phase: "P1 参考线",
  version: "0.1.0"
});
