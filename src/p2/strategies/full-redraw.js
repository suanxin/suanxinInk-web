// SPDX-License-Identifier: Apache-2.0

import { drawActiveOnTop, drawFullViewport } from "./common.js";
import { fillPaper } from "../draw.js";

/** A: no cache. Redraw every visible history stroke on every frame. */
export class FullRedrawStrategy {
  constructor({ canvas, ctx, scene, width, height, dpr }) {
    this.name = "A";
    this.canvas = canvas;
    this.ctx = ctx;
    this.scene = scene;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.frameCount = 0;
    this.lastVectorStrokesDrawn = 0;
    this.totalVectorStrokesDrawn = 0;
    this.lastCacheReuseRatio = 0;
  }

  resize(width, height, dpr) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
  }

  render(viewport, active, dynamicStrokes, _gestureActive) {
    this.frameCount += 1;
    fillPaper(this.ctx, this.canvas);
    const visibleCount = drawFullViewport(this.ctx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr);
    this.lastVectorStrokesDrawn = visibleCount;
    this.totalVectorStrokesDrawn += visibleCount;
    this.lastCacheReuseRatio = 0;
    drawActiveOnTop(this.ctx, active, viewport, this.width, this.height, this.dpr);
    return visibleCount;
  }

  addDynamicStroke() {}

  finishInteraction() {
    return { ms: 0, rebuilt: false, strokesDrawn: 0 };
  }

  getStats() {
    return {
      strategy: "A",
      frameCount: this.frameCount,
      cacheBytesEstimate: 0,
      fullRedrawFrames: this.frameCount,
      lastVectorStrokesDrawn: this.lastVectorStrokesDrawn,
      totalVectorStrokesDrawn: this.totalVectorStrokesDrawn,
      lastCacheReuseRatio: 0
    };
  }

  dispose() {}
}
