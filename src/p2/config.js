// SPDX-License-Identifier: Apache-2.0

import { RENDER } from "../config.js";

export const P2 = Object.freeze({
  canvasWidth: 1478,
  canvasHeight: 773.75,
  dpr: 1,
  strokeWidth: RENDER.strokeWidth,
  paperColor: RENDER.paperColor,
  colors: RENDER.syntheticColors,
  sceneSeed: 20261218,
  gridCellSize: 256,
  tileCss: 512,
  tilePadCss: 1,
  tileCacheBytes: 128 * 1024 * 1024,
  longFrameFactor: 1.5,
  stallThresholdMs: 1000,
  warmupFrames: 3,
  defaultRefreshMs: 1000 / 60,
  tileMaxLevels: 3,
  // Gesture-time low-resolution fallback was tested and was slower in pan+zoom stress; keep off by default.
  previewScale: 0.25,
  previewFallbackThreshold: 1000000000
});
