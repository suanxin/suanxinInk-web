// SPDX-License-Identifier: Apache-2.0

import { P2 } from "../config.js";
import { drawActiveOnTop, drawFullViewport, drawVisibleScreenRect, drawLowResViewport, countVisibleInScreenRects, fullScreenRect } from "./common.js";
import { fillPaper, fillPaperRect, drawFlatStroke } from "../draw.js";
import { applyViewportTransform, cloneViewport, intersectRect, mapViewportRect, sameViewport, subtractRect } from "../viewport.js";

/** B: a viewport-sized bitmap, shifted and extended on pan, previewed on zoom. */
export class ScreenBitmapStrategy {
  constructor({ canvas, ctx, scene, width, height, dpr }) {
    this.name = "B";
    this.canvas = canvas;
    this.ctx = ctx;
    this.scene = scene;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.cacheCanvas = document.createElement("canvas");
    this.cacheCanvas.width = canvas.width;
    this.cacheCanvas.height = canvas.height;
    this.cacheCtx = this.cacheCanvas.getContext("2d", { alpha: false });
    this.scratchCanvas = document.createElement("canvas");
    this.scratchCanvas.width = canvas.width;
    this.scratchCanvas.height = canvas.height;
    this.scratchCtx = this.scratchCanvas.getContext("2d", { alpha: false });
    this.cacheViewport = null;
    this.valid = false;
    this.previewMode = false;
    this.fullRebuilds = 0;
    this.panReuses = 0;
    this.previewFrames = 0;
    this.lastRestoreMs = 0;
    this.lastDynamicStrokes = null;
    this.previewCanvas = document.createElement("canvas");
    this.previewCanvas.width = Math.max(1, Math.round(canvas.width * P2.previewScale));
    this.previewCanvas.height = Math.max(1, Math.round(canvas.height * P2.previewScale));
    this.previewCtx = this.previewCanvas.getContext("2d", { alpha: false });
    this.preview = { canvas: this.previewCanvas, ctx: this.previewCtx, scale: P2.previewScale };
    this.lowResPreviewFrames = 0;
  }

  rebuild(viewport, dynamicStrokes) {
    const ctx = this.cacheCtx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.cacheCanvas.width, this.cacheCanvas.height);
    ctx.restore();
    fillPaper(ctx, this.cacheCanvas);
    drawFullViewport(ctx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr);
    this.cacheViewport = cloneViewport(viewport);
    this.valid = true;
    this.previewMode = false;
    this.fullRebuilds += 1;
  }

  /** Compose the old bitmap at a new viewport, filling newly exposed strips from vectors. */
  composeFromBitmap(targetCtx, sourceCanvas, sourceViewport, viewport, dynamicStrokes) {
    const full = fullScreenRect(this.width, this.height);
    fillPaper(targetCtx, this.canvas);
    const mapped = mapViewportRect(sourceViewport, viewport, this.width, this.height);
    const covered = intersectRect(mapped, full);
    if (!covered) {
      drawVisibleScreenRect(targetCtx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, full);
      return;
    }
    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.imageSmoothingEnabled = Math.abs(sourceViewport.zoom - viewport.zoom) > 1e-9;
    targetCtx.imageSmoothingQuality = "low";
    targetCtx.drawImage(sourceCanvas, 0, 0, sourceCanvas.width, sourceCanvas.height, mapped.left * this.dpr, mapped.top * this.dpr, (mapped.right - mapped.left) * this.dpr, (mapped.bottom - mapped.top) * this.dpr);
    targetCtx.restore();
    const strips = subtractRect(full, mapped);
    for (const strip of strips) {
      fillPaperRect(targetCtx, strip, this.dpr);
      drawVisibleScreenRect(targetCtx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, strip);
    }
  }

  render(viewport, active, dynamicStrokes, gestureActive) {
    this.lastDynamicStrokes = dynamicStrokes;
    if (!this.valid) {
      this.rebuild(viewport, dynamicStrokes);
    } else if (sameViewport(this.cacheViewport, viewport)) {
      this.previewMode = false;
    } else if (Math.abs(this.cacheViewport.zoom - viewport.zoom) <= 1e-6) {
      const oldCache = this.cacheCanvas;
      const oldViewport = this.cacheViewport;
      this.composeFromBitmap(this.scratchCtx, oldCache, oldViewport, viewport, dynamicStrokes);
      this.cacheCanvas = this.scratchCanvas;
      this.cacheCtx = this.scratchCtx;
      this.scratchCanvas = oldCache;
      this.scratchCtx = oldCache.getContext("2d", { alpha: false });
      this.cacheViewport = cloneViewport(viewport);
      this.previewMode = false;
      this.panReuses += 1;
    } else if (gestureActive) {
      const full = fullScreenRect(this.width, this.height);
      const mapped = mapViewportRect(this.cacheViewport, viewport, this.width, this.height);
      const strips = subtractRect(full, mapped);
      const stripStrokes = countVisibleInScreenRects(this.scene, dynamicStrokes, viewport, this.width, this.height, strips);
      if (stripStrokes >= P2.previewFallbackThreshold) {
        drawLowResViewport(this.ctx, this.canvas, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, this.preview);
        this.lowResPreviewFrames += 1;
      } else {
        this.composeFromBitmap(this.ctx, this.cacheCanvas, this.cacheViewport, viewport, dynamicStrokes);
      }
      this.previewMode = true;
      this.previewFrames += 1;
      drawActiveOnTop(this.ctx, active, viewport, this.width, this.height, this.dpr);
      return;
    } else {
      this.rebuild(viewport, dynamicStrokes);
    }
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(this.cacheCanvas, 0, 0);
    this.ctx.restore();
    drawActiveOnTop(this.ctx, active, viewport, this.width, this.height, this.dpr);
  }

  addDynamicStroke(stroke, viewport) {
    if (!this.valid || this.previewMode || !sameViewport(this.cacheViewport, viewport)) return;
    this.cacheCtx.save();
    applyViewportTransform(this.cacheCtx, viewport, this.width, this.height, this.dpr);
    drawFlatStroke(this.cacheCtx, stroke);
    this.cacheCtx.restore();
  }

  finishInteraction(viewport, dynamicStrokes = []) {
    const startedAt = performance.now();
    let rebuilt = false;
    if (!this.valid || !sameViewport(this.cacheViewport, viewport, 1e-5)) {
      this.rebuild(viewport, dynamicStrokes);
      rebuilt = true;
    }
    this.previewMode = false;
    this.lastRestoreMs = performance.now() - startedAt;
    return { ms: this.lastRestoreMs, rebuilt };
  }

  getStats() {
    const bytes = (this.cacheCanvas.width * this.cacheCanvas.height + this.scratchCanvas.width * this.scratchCanvas.height) * 4;
    return {
      strategy: "B",
      cacheBytesEstimate: bytes,
      fullRebuilds: this.fullRebuilds,
      panReuses: this.panReuses,
      previewFrames: this.previewFrames,
      lowResPreviewFrames: this.lowResPreviewFrames,
      lastRestoreMs: this.lastRestoreMs,
      cacheValid: this.valid
    };
  }

  dispose() {
    for (const canvas of [this.cacheCanvas, this.scratchCanvas]) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.valid = false;
    this.cacheViewport = null;
    this.lastDynamicStrokes = null;
  }
}