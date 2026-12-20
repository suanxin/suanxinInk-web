// SPDX-License-Identifier: Apache-2.0

import {
  DEFAULT_BAND_HEIGHT,
  computeStrokeBBox,
  getBandRect,
  getStrokeBandRange,
  hitTestStrokesBySegment,
  renderStrokeToContext
} from "./band-model.js";
import { getShapeVisualBounds, hitTestSingleShape, renderShapeToContext } from "../sdk/shapes.js";
import { TempInkManager } from "../sdk/ink-recognizer.js";

/**
 * Segmented transparent DOM-positioned Canvas overlay.
 * - Mounts inside a position:relative content container so scrolling is 100% browser-native.
 * - Lazily allocates band canvases only when strokes intersect them, and releases empty bands.
 * - Zero redraw on scroll events.
 * - rAF-throttled live stroke rendering so high-rate 260Hz pens never over-draw between frames.
 */
export class SegmentedAnnotationLayer {
  constructor(options) {
    this.contentEl = options.contentEl;
    this.scrollEl = options.scrollEl || null;
    this.bandHeight = options.bandHeight || DEFAULT_BAND_HEIGHT;
    this.showBandGuides = Boolean(options.showBandGuides);
    this.blendMode = options.blendMode || "normal"; // "normal" | "multiply"
    this.onStatsChange = options.onStatsChange || (() => {});

    this.strokes = [];
    this.shapes = [];
    this.bands = new Map(); // bandIndex -> { canvas, ctx, top, height, pixelWidth, pixelHeight, strokeIds: Set }
    this.scrollRedrawCount = 0; // Should ALWAYS remain 0

    this.overlayEl = document.createElement("div");
    this.overlayEl.className = "p3-band-overlay";
    this.overlayEl.style.position = "absolute";
    this.overlayEl.style.left = "0";
    this.overlayEl.style.top = "0";
    this.overlayEl.style.width = "100%";
    this.overlayEl.style.height = "100%";
    this.overlayEl.style.pointerEvents = "none";
    this.overlayEl.style.zIndex = "10";

    this.guidesEl = document.createElement("div");
    this.guidesEl.className = "p3-band-guides";
    this.overlayEl.appendChild(this.guidesEl);

    // Live stroke canvas: positioned dynamically around active stroke viewport to support seamless cross-band drawing
    this.liveCanvas = document.createElement("canvas");
    this.liveCanvas.className = "p3-live-canvas";
    this.liveCanvas.style.position = "absolute";
    this.liveCanvas.style.left = "0";
    this.liveCanvas.style.top = "0";
    this.liveCanvas.style.pointerEvents = "none";
    this.liveCanvas.style.zIndex = "15";
    this.liveCtx = this.liveCanvas.getContext("2d");
    this.liveTop = 0;
    this.liveHeight = 0;
    this.pendingLiveStroke = null;
    this.pendingLiveShape = null;
    this.liveRaf = null;
    this.overlayEl.appendChild(this.liveCanvas);

    this.tempCanvas = document.createElement("canvas");
    this.tempCanvas.className = "p3-temp-canvas";
    this.tempCanvas.style.position = "absolute";
    this.tempCanvas.style.left = "0";
    this.tempCanvas.style.top = "0";
    this.tempCanvas.style.pointerEvents = "none";
    this.tempCanvas.style.zIndex = "14";
    this.tempCtx = this.tempCanvas.getContext("2d");
    this.tempInk = new TempInkManager(1800, 400);
    this.tempRaf = null;
    this.overlayEl.appendChild(this.tempCanvas);

    this.contentEl.style.position = "relative";
    this.contentEl.appendChild(this.overlayEl);

    this.applyBlendMode(this.blendMode);
    this.syncGuides();
  }

  getPageMetrics() {
    const width = Math.max(1, Math.ceil(this.contentEl.scrollWidth || this.contentEl.clientWidth));
    const height = Math.max(1, Math.ceil(this.contentEl.scrollHeight || this.contentEl.clientHeight));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const totalBands = Math.max(1, Math.ceil(height / this.bandHeight));
    return { width, height, dpr, totalBands };
  }

  applyBlendMode(mode) {
    this.blendMode = mode === "multiply" ? "multiply" : "normal";
    this.overlayEl.style.mixBlendMode = this.blendMode;
  }

  setShowBandGuides(show) {
    this.showBandGuides = Boolean(show);
    this.syncGuides();
  }

  setBandHeight(nextHeight) {
    const h = Math.max(256, Number(nextHeight) || DEFAULT_BAND_HEIGHT);
    if (h === this.bandHeight) return;
    this.bandHeight = h;
    this.rebuildAllBands();
    this.syncGuides();
  }

  syncGuides() {
    this.guidesEl.innerHTML = "";
    if (!this.showBandGuides) return;
    const { height, totalBands } = this.getPageMetrics();
    for (let i = 0; i < totalBands; i++) {
      const rect = getBandRect(i, this.bandHeight, height);
      const line = document.createElement("div");
      line.className = "p3-band-guide-line";
      line.style.top = `${rect.top}px`;
      line.style.height = `${rect.height}px`;
      const label = document.createElement("span");
      label.className = "p3-band-guide-label";
      label.textContent = `Band #${i} (${rect.top}–${rect.top + rect.height}px)`;
      line.appendChild(label);
      this.guidesEl.appendChild(line);
    }
  }

  ensureBand(bandIndex) {
    const existing = this.bands.get(bandIndex);
    if (existing) return existing;

    const { width, height, dpr } = this.getPageMetrics();
    const rect = getBandRect(bandIndex, this.bandHeight, height);
    if (rect.height <= 0) return null;

    const canvas = document.createElement("canvas");
    canvas.className = "p3-band-canvas";
    canvas.dataset.bandIndex = String(bandIndex);
    canvas.style.position = "absolute";
    canvas.style.left = "0";
    canvas.style.top = `${rect.top}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${rect.height}px`;
    canvas.style.pointerEvents = "none";

    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.overlayEl.insertBefore(canvas, this.liveCanvas);
    const band = {
      index: bandIndex,
      canvas,
      ctx,
      top: rect.top,
      height: rect.height,
      width,
      dpr,
      pixelWidth,
      pixelHeight,
      strokeIds: new Set()
    };
    this.bands.set(bandIndex, band);
    return band;
  }

  releaseBand(bandIndex) {
    const band = this.bands.get(bandIndex);
    if (!band) return;
    band.canvas.width = 0;
    band.canvas.height = 0;
    band.canvas.remove();
    this.bands.delete(bandIndex);
  }

  beginLiveStroke(stroke) {
    this.pendingLiveStroke = stroke;
    this.flushLiveStroke();
  }

  updateLiveStroke(stroke) {
    if (!stroke || !stroke.points || stroke.points.length === 0) return;
    this.pendingLiveStroke = stroke;
    if (this.liveRaf) return;
    this.liveRaf = requestAnimationFrame(() => {
      this.liveRaf = null;
      this.flushLiveStroke();
    });
  }

  flushLiveStroke() {
    const stroke = this.pendingLiveStroke;
    if (!stroke || !stroke.points || stroke.points.length === 0) return;
    const { width, height, dpr } = this.getPageMetrics();
    const pad = Math.max(32, (stroke.width || 16) * 2);
    const bbox = computeStrokeBBox(stroke.points, pad);
    const top = Math.max(0, Math.floor(bbox.minY));
    const bottom = Math.min(height, Math.ceil(bbox.maxY));
    const liveH = Math.max(64, bottom - top);

    const targetPW = Math.max(1, Math.round(width * dpr));
    const targetPH = Math.max(1, Math.round(liveH * dpr));

    this.liveCanvas.style.top = `${top}px`;
    this.liveCanvas.style.width = `${width}px`;
    this.liveCanvas.style.height = `${liveH}px`;
    if (this.liveCanvas.width !== targetPW || this.liveCanvas.height !== targetPH) {
      this.liveCanvas.width = targetPW;
      this.liveCanvas.height = targetPH;
    }
    this.liveTop = top;
    this.liveHeight = liveH;

    this.liveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.liveCtx.clearRect(0, 0, width, liveH);
    renderStrokeToContext(this.liveCtx, stroke, { offsetY: top });
  }

  updateLiveShape(shape) {
    this.pendingLiveShape = shape;
    if (!shape) {
      this.clearLiveStroke();
      return;
    }
    const { width, height, dpr } = this.getPageMetrics();
    const vb = getShapeVisualBounds(shape);
    const pad = 24;
    const top = Math.max(0, Math.floor(vb.y - pad));
    const bottom = Math.min(height, Math.ceil(vb.y + vb.height + pad));
    const liveH = Math.max(64, bottom - top);
    const targetPW = Math.max(1, Math.round(width * dpr));
    const targetPH = Math.max(1, Math.round(liveH * dpr));
    this.liveCanvas.style.top = `${top}px`;
    this.liveCanvas.style.width = `${width}px`;
    this.liveCanvas.style.height = `${liveH}px`;
    if (this.liveCanvas.width !== targetPW || this.liveCanvas.height !== targetPH) {
      this.liveCanvas.width = targetPW;
      this.liveCanvas.height = targetPH;
    }
    this.liveTop = top;
    this.liveHeight = liveH;
    this.liveCtx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
    this.liveCtx.clearRect(0, top, width, liveH);
    renderShapeToContext(this.liveCtx, shape);
  }

  getShapeBandRange(shape, totalBands) {
    const vb = getShapeVisualBounds(shape);
    return getStrokeBandRange(
      { minX: vb.x, minY: vb.y, maxX: vb.x + vb.width, maxY: vb.y + vb.height },
      this.bandHeight,
      totalBands
    );
  }

  commitShape(shape) {
    if (!shape) return;
    const { totalBands } = this.getPageMetrics();
    const range = this.getShapeBandRange(shape, totalBands);
    this.shapes.push(shape);
    for (const bandIndex of range.indices) {
      const band = this.ensureBand(bandIndex);
      if (!band) continue;
      band.ctx.save();
      band.ctx.setTransform(band.dpr, 0, 0, band.dpr, 0, -band.top * band.dpr);
      renderShapeToContext(band.ctx, shape);
      band.ctx.restore();
    }
    this.clearLiveStroke();
    this.emitStats();
  }

  addTempItem(kind, data) {
    this.tempInk.add(kind, data);
    this.scheduleTempInkLoop();
  }

  scheduleTempInkLoop() {
    if (this.tempRaf) return;
    const step = () => {
      this.tempRaf = null;
      this.flushTempInk();
      if (this.tempInk.hasActive()) {
        this.tempRaf = requestAnimationFrame(step);
      }
    };
    this.tempRaf = requestAnimationFrame(step);
  }

  flushTempInk() {
    const items = this.tempInk.getRenderList();
    if (items.length === 0) {
      if (this.tempCanvas.width > 0 && this.tempCanvas.height > 0) {
        this.tempCtx.setTransform(1, 0, 0, 1, 0, 0);
        this.tempCtx.clearRect(0, 0, this.tempCanvas.width, this.tempCanvas.height);
      }
      return;
    }
    const { width, height, dpr } = this.getPageMetrics();
    let minY = Infinity;
    let maxY = -Infinity;
    for (const it of items) {
      if (it.kind === "stroke" && it.data?.points?.length) {
        const b = computeStrokeBBox(it.data.points, Math.max(24, (it.data.width || 8) * 2));
        if (b.minY < minY) minY = b.minY;
        if (b.maxY > maxY) maxY = b.maxY;
      } else if (it.kind === "shape" && it.data) {
        const vb = getShapeVisualBounds(it.data);
        if (vb.y - 24 < minY) minY = vb.y - 24;
        if (vb.y + vb.height + 24 > maxY) maxY = vb.y + vb.height + 24;
      }
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) return;
    const top = Math.max(0, Math.floor(minY));
    const bottom = Math.min(height, Math.ceil(maxY));
    const tempH = Math.max(64, bottom - top);
    const targetPW = Math.max(1, Math.round(width * dpr));
    const targetPH = Math.max(1, Math.round(tempH * dpr));
    this.tempCanvas.style.top = `${top}px`;
    this.tempCanvas.style.width = `${width}px`;
    this.tempCanvas.style.height = `${tempH}px`;
    if (this.tempCanvas.width !== targetPW || this.tempCanvas.height !== targetPH) {
      this.tempCanvas.width = targetPW;
      this.tempCanvas.height = targetPH;
    }
    this.tempCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.tempCtx.clearRect(0, 0, width, tempH);
    for (const it of items) {
      this.tempCtx.save();
      this.tempCtx.globalAlpha = it.alpha;
      if (it.kind === "stroke") {
        renderStrokeToContext(this.tempCtx, it.data, { offsetY: top });
      } else {
        this.tempCtx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
        renderShapeToContext(this.tempCtx, it.data);
      }
      this.tempCtx.restore();
    }
  }

  clearLiveStroke() {
    this.pendingLiveStroke = null;
    this.pendingLiveShape = null;
    if (this.liveRaf) {
      cancelAnimationFrame(this.liveRaf);
      this.liveRaf = null;
    }
    if (this.liveCanvas.width > 0 && this.liveCanvas.height > 0) {
      this.liveCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.liveCtx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
    }
  }

  commitStroke(stroke) {
    if (!stroke || !stroke.points || stroke.points.length === 0) return;
    const pad = (stroke.width || 4) * 0.6 + 2;
    if (!stroke.bbox) {
      stroke.bbox = computeStrokeBBox(stroke.points, pad);
    }
    const { totalBands } = this.getPageMetrics();
    const range = getStrokeBandRange(stroke.bbox, this.bandHeight, totalBands);
    this.strokes.push(stroke);

    for (const bandIndex of range.indices) {
      const band = this.ensureBand(bandIndex);
      if (!band) continue;
      band.strokeIds.add(stroke.id);
      renderStrokeToContext(band.ctx, stroke, { offsetY: band.top });
    }

    this.clearLiveStroke();
    this.emitStats();
  }

  eraseBySegment(x1, y1, x2, y2, eraserRadius = 12) {
    const hitIds = hitTestStrokesBySegment(this.strokes, x1, y1, x2, y2, eraserRadius);
    const hitShapeIds = [];
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / Math.max(4, eraserRadius * 0.5)));
    for (const sh of this.shapes) {
      if (sh.locked) continue;
      let hit = false;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (hitTestSingleShape(sh, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, eraserRadius, { forEraser: true })) {
          hit = true;
          break;
        }
      }
      if (hit) hitShapeIds.push(sh.id);
    }
    if (hitIds.length === 0 && hitShapeIds.length === 0) return [];
    const hitSet = new Set(hitIds);
    const hitShapeSet = new Set(hitShapeIds);
    const affectedBands = new Set();
    const { totalBands } = this.getPageMetrics();

    const remaining = [];
    for (const stroke of this.strokes) {
      if (hitSet.has(stroke.id)) {
        const range = getStrokeBandRange(stroke.bbox, this.bandHeight, totalBands);
        for (const b of range.indices) affectedBands.add(b);
      } else {
        remaining.push(stroke);
      }
    }
    this.strokes = remaining;

    const remainingShapes = [];
    for (const sh of this.shapes) {
      if (hitShapeSet.has(sh.id)) {
        const range = this.getShapeBandRange(sh, totalBands);
        for (const b of range.indices) affectedBands.add(b);
      } else {
        remainingShapes.push(sh);
      }
    }
    this.shapes = remainingShapes;

    for (const bandIndex of affectedBands) {
      this.redrawBand(bandIndex);
    }
    this.emitStats();
    return [...hitIds, ...hitShapeIds];
  }

  redrawBand(bandIndex) {
    const { totalBands } = this.getPageMetrics();
    const intersecting = [];
    for (const stroke of this.strokes) {
      const range = getStrokeBandRange(stroke.bbox, this.bandHeight, totalBands);
      if (bandIndex >= range.startBand && bandIndex <= range.endBand) {
        intersecting.push(stroke);
      }
    }
    const intersectingShapes = [];
    for (const sh of this.shapes) {
      const range = this.getShapeBandRange(sh, totalBands);
      if (bandIndex >= range.startBand && bandIndex <= range.endBand) {
        intersectingShapes.push(sh);
      }
    }
    if (intersecting.length === 0 && intersectingShapes.length === 0) {
      this.releaseBand(bandIndex);
      return;
    }
    const band = this.ensureBand(bandIndex);
    if (!band) return;
    band.ctx.setTransform(band.dpr, 0, 0, band.dpr, 0, 0);
    band.ctx.clearRect(0, 0, band.width, band.height);
    band.strokeIds.clear();
    for (const sh of intersectingShapes) {
      band.ctx.save();
      band.ctx.setTransform(band.dpr, 0, 0, band.dpr, 0, -band.top * band.dpr);
      renderShapeToContext(band.ctx, sh);
      band.ctx.restore();
    }
    for (const stroke of intersecting) {
      band.strokeIds.add(stroke.id);
      renderStrokeToContext(band.ctx, stroke, { offsetY: band.top });
    }
  }

  setStrokes(nextStrokes, nextShapes = null) {
    this.strokes = (nextStrokes || []).map((s) => ({
      ...s,
      bbox: s.bbox || computeStrokeBBox(s.points, (s.width || 4) * 0.6 + 2)
    }));
    if (nextShapes !== null) {
      this.shapes = structuredClone(nextShapes || []);
    }
    this.rebuildAllBands();
  }

  setShapes(nextShapes) {
    this.shapes = structuredClone(nextShapes || []);
    this.rebuildAllBands();
  }

  clearAll() {
    this.strokes = [];
    this.shapes = [];
    for (const idx of Array.from(this.bands.keys())) {
      this.releaseBand(idx);
    }
    this.clearLiveStroke();
    this.emitStats();
  }

  rebuildAllBands() {
    for (const idx of Array.from(this.bands.keys())) {
      this.releaseBand(idx);
    }
    const { totalBands } = this.getPageMetrics();
    for (const sh of this.shapes) {
      const range = this.getShapeBandRange(sh, totalBands);
      for (const bandIndex of range.indices) {
        const band = this.ensureBand(bandIndex);
        if (!band) continue;
        band.ctx.save();
        band.ctx.setTransform(band.dpr, 0, 0, band.dpr, 0, -band.top * band.dpr);
        renderShapeToContext(band.ctx, sh);
        band.ctx.restore();
      }
    }
    for (const stroke of this.strokes) {
      const range = getStrokeBandRange(stroke.bbox, this.bandHeight, totalBands);
      for (const bandIndex of range.indices) {
        const band = this.ensureBand(bandIndex);
        if (!band) continue;
        band.strokeIds.add(stroke.id);
        renderStrokeToContext(band.ctx, stroke, { offsetY: band.top });
      }
    }
    this.emitStats();
  }

  getStats() {
    const { width, height, dpr, totalBands } = this.getPageMetrics();
    let allocatedPixels = 0;
    const activeBandIndices = [];
    for (const [idx, band] of this.bands.entries()) {
      allocatedPixels += band.pixelWidth * band.pixelHeight;
      activeBandIndices.push(idx);
    }
    activeBandIndices.sort((a, b) => a - b);
    const estimatedVramMB = (allocatedPixels * 4) / (1024 * 1024);
    const fullPagePixels = Math.round(width * dpr) * Math.round(height * dpr);
    const fullPageVramMB = (fullPagePixels * 4) / (1024 * 1024);

    return {
      pageWidth: width,
      pageHeight: height,
      dpr,
      bandHeight: this.bandHeight,
      totalBands,
      activeBands: this.bands.size,
      activeBandIndices,
      strokeCount: this.strokes.length,
      shapeCount: this.shapes.length,
      allocatedPixels,
      estimatedVramMB: Number(estimatedVramMB.toFixed(2)),
      fullPageVramMB: Number(fullPageVramMB.toFixed(2)),
      scrollRedrawCount: this.scrollRedrawCount
    };
  }

  emitStats() {
    this.onStatsChange(this.getStats());
  }

  destroy() {
    if (this.tempRaf) {
      cancelAnimationFrame(this.tempRaf);
      this.tempRaf = null;
    }
    this.tempInk.clear();
    this.clearAll();
    this.overlayEl.remove();
  }
}
