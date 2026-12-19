// SPDX-License-Identifier: Apache-2.0

import { LiveFreehandStroke } from "../core/geometry.js";
import {
  cacheStrokeOutline,
  computeStrokeBBox,
  hitTestStrokesBySegment,
  renderStrokeToContext
} from "../p3/band-model.js";
import { PointerStrokeGuard } from "./input-guard.js";
import {
  PAPER_TEMPLATES,
  createArrayPrimitive,
  createGraphNodePrimitive,
  createMatrixPrimitive,
  createTextPrimitive,
  getShapeBounds,
  hitTestShape,
  moveShapeBy,
  renderShapeToContext,
  resizeShapeByHandle
} from "./shapes.js";

const SHAPE_DRAW_TOOLS = new Set(["line", "arrow", "rect", "ellipse"]);

const PAPER_BG = "#f7f4ec";
const OVERVIEW_MAX_DIM = 2048;
const OVERVIEW_MAX_BYTES = Math.floor(32 * 1024 * 1024 * 0.3); // <= 30% of 32MB cap

export function hitTestImage(images, wx, wy, includeLocked = false) {
  for (let i = images.length - 1; i >= 0; i--) {
    const img = images[i];
    if (!includeLocked && img.locked) continue;
    if (wx >= img.x && wx <= img.x + img.width && wy >= img.y && wy <= img.y + img.height) {
      return img;
    }
  }
  return null;
}

export function hitTestImageHandle(img, wx, wy, handleWorldRadius = 10) {
  if (!img) return null;
  const corners = [
    { name: "nw", x: img.x, y: img.y },
    { name: "ne", x: img.x + img.width, y: img.y },
    { name: "sw", x: img.x, y: img.y + img.height },
    { name: "se", x: img.x + img.width, y: img.y + img.height }
  ];
  for (const c of corners) {
    if (Math.abs(wx - c.x) <= handleWorldRadius && Math.abs(wy - c.y) <= handleWorldRadius) {
      return c.name;
    }
  }
  return null;
}

export function computeResizedImageRect(origin, handle, dx, dy, minSize = 48) {
  const aspect = origin.width / Math.max(1, origin.height);
  let nextW = origin.width;
  if (handle === "se" || handle === "ne") nextW = origin.width + dx;
  else nextW = origin.width - dx;

  nextW = Math.max(minSize, nextW);
  const nextH = Math.max(minSize / Math.max(0.2, aspect), nextW / aspect);

  let nextX = origin.x;
  let nextY = origin.y;
  if (handle === "nw" || handle === "sw") {
    nextX = origin.x + (origin.width - nextW);
  }
  if (handle === "nw" || handle === "ne") {
    nextY = origin.y + (origin.height - nextH);
  }
  return { x: nextX, y: nextY, width: nextW, height: nextH };
}

/**
 * Infinite Canvas Whiteboard with 2-layer compositing + smooth P1 LiveFreehandStroke geometry:
 * - Layer 1 (historyCanvas): static cached bitmap of paper bg, dot grid, pasted images, and all committed strokes.
 *   Never redrawn while actively writing! Committing a stroke only appends that single stroke onto historyCanvas (O(1)).
 * - Layer 2 (liveCanvas): transparent overlay strictly for the single active stroke and ephemeral laser trail.
 *   Pen strokes push samples incrementally into P1's LiveFreehandStroke (O(1) causal streamline + outline)
 *   and fill a single closed quadratic Bezier outline on rAF (zero history redraws, zero segment-joint aliasing).
 * - Plus bounded World Overview Bitmap (P2.2-inspired) for smooth pan/zoom gestures with large stroke counts.
 */
export class InfiniteWhiteboard {
  constructor(options) {
    this.containerEl = options.containerEl;
    this.getToolConfig = options.getToolConfig;
    this.onCommitStrokes = options.onCommitStrokes || (() => {});
    this.onCommitImages = options.onCommitImages || (() => {});
    this.onCommitShapes = options.onCommitShapes || (() => {});
    this.onViewportChange = options.onViewportChange || (() => {});
    this.onActiveSurface = options.onActiveSurface || (() => {});
    this.loadImageBlob = options.loadImageBlob || (async () => null);

    this.strokes = [];
    this.shapes = [];
    this.images = [];
    this.paperTemplate = "dot";
    this.nextGraphNodeNum = 1;
    this.bitmapCache = new Map(); // blobId -> HTMLImageElement
    this.selectedImageId = null;
    this.selectedShapeId = null;
    this.activeShape = null;
    this.shapeDragState = null;

    this.viewport = { offsetX: 0, offsetY: 0, zoom: 1 };
    this.spacePressed = false;
    this.panState = null;
    this.imageDragState = null;

    this.guard = new PointerStrokeGuard();
    this.activeStroke = null;
    this.liveFreehand = new LiveFreehandStroke();
    this.liveRaf = null;
    this.eraserPrev = null;
    this.eraserDirty = false;

    // Performance diagnostics counters (useful for automated tests & profiling)
    this.historyRenderCount = 0;

    // Laser pointer ephemeral trail
    this.laserPoints = [];
    this.laserRaf = null;

    // Bounded World Overview Bitmap (Layer 0 full-coverage cache)
    this.overviewCanvas = document.createElement("canvas");
    this.overviewCtx = this.overviewCanvas.getContext("2d");
    this.overviewBounds = null;
    this.overviewDirty = true;
    this.isGesturing = false;
    this.gestureTimer = null;

    // Ensure container anchors stacked canvases cleanly
    if (getComputedStyle(this.containerEl).position === "static") {
      this.containerEl.style.position = "relative";
    }

    // Layer 1: History canvas (receives committed ink & images)
    this.historyCanvas = document.createElement("canvas");
    this.historyCanvas.className = "sx-wb-history-canvas";
    this.historyCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;";
    this.historyCtx = this.historyCanvas.getContext("2d");

    // Layer 2: Live/interaction canvas (top layer receives pointer events)
    this.canvas = document.createElement("canvas");
    this.canvas.className = "sx-wb-canvas";
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair;";
    this.ctx = this.canvas.getContext("2d");

    this.containerEl.appendChild(this.historyCanvas);
    this.containerEl.appendChild(this.canvas);

    this.bindEvents();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.containerEl);
    this.resize();
  }

  resize() {
    const rect = this.containerEl.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    this.historyCanvas.width = pw;
    this.historyCanvas.height = ph;
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.renderHistory();
    this.renderLiveFull();
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.viewport.offsetX) / this.viewport.zoom,
      y: (sy - this.viewport.offsetY) / this.viewport.zoom
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: wx * this.viewport.zoom + this.viewport.offsetX,
      y: wy * this.viewport.zoom + this.viewport.offsetY
    };
  }

  setSpacePressed(pressed) {
    this.spacePressed = Boolean(pressed);
    this.canvas.style.cursor = this.spacePressed ? "grab" : "crosshair";
  }

  setZoom(nextZoom, anchorSx = this.cssWidth * 0.5, anchorSy = this.cssHeight * 0.5) {
    const clamped = Math.max(0.25, Math.min(4.0, nextZoom));
    const worldBefore = this.screenToWorld(anchorSx, anchorSy);
    this.viewport.zoom = clamped;
    this.viewport.offsetX = anchorSx - worldBefore.x * clamped;
    this.viewport.offsetY = anchorSy - worldBefore.y * clamped;
    this.markGesture();
    this.onViewportChange({ ...this.viewport });
    this.renderHistory();
  }

  resetView() {
    this.viewport = { offsetX: 0, offsetY: 0, zoom: 1 };
    this.onViewportChange({ ...this.viewport });
    this.renderHistory();
  }

  markGesture() {
    this.isGesturing = true;
    clearTimeout(this.gestureTimer);
    this.gestureTimer = setTimeout(() => {
      this.isGesturing = false;
      this.renderHistory();
    }, 120);
  }

  async loadPageData(page) {
    this.strokes = structuredClone(page?.strokes || []);
    this.shapes = structuredClone(page?.shapes || []);
    this.images = structuredClone(page?.images || []);
    this.paperTemplate = page?.paperTemplate || "dot";
    this.viewport = page?.viewport ? { ...page.viewport } : { offsetX: 0, offsetY: 0, zoom: 1 };
    this.selectedImageId = null;
    this.selectedShapeId = null;
    this.overviewDirty = true;

    for (const img of this.images) {
      if (!this.bitmapCache.has(img.blobId)) {
        const blob = await this.loadImageBlob(img.blobId);
        if (blob) {
          const el = await blobToImage(blob);
          this.bitmapCache.set(img.blobId, el);
        }
      }
    }
    this.onViewportChange({ ...this.viewport });
    this.renderHistory();
    this.clearLive();
  }

  async addPastedImageBlob(blobId, blob) {
    const imgEl = await blobToImage(blob);
    this.bitmapCache.set(blobId, imgEl);

    const maxW = Math.min(480, Math.max(220, this.cssWidth * 0.65));
    const scale = imgEl.naturalWidth > maxW ? maxW / imgEl.naturalWidth : 1;
    const width = Math.round(imgEl.naturalWidth * scale);
    const height = Math.round(imgEl.naturalHeight * scale);
    const center = this.screenToWorld(this.cssWidth * 0.5, this.cssHeight * 0.5);

    const record = {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      blobId,
      x: Math.round(center.x - width * 0.5),
      y: Math.round(center.y - height * 0.5),
      width,
      height
    };
    this.images.push(record);
    this.selectedImageId = record.id;
    this.onCommitImages(structuredClone(this.images));
    this.renderHistory();
    return record;
  }

  deleteSelectedImage() {
    if (!this.selectedImageId) return false;
    const before = this.images.length;
    this.images = this.images.filter((i) => i.id !== this.selectedImageId);
    this.selectedImageId = null;
    if (this.images.length !== before) {
      this.onCommitImages(structuredClone(this.images));
      this.renderHistory();
      return true;
    }
    return false;
  }


  lockSelectedImage() {
    if (!this.selectedImageId) return false;
    const idx = this.images.findIndex((i) => i.id === this.selectedImageId);
    if (idx < 0) return false;
    const [img] = this.images.splice(idx, 1);
    img.locked = true;
    this.images.unshift(img); // send to bottom layer (置底锁定)
    this.selectedImageId = null;
    this.onCommitImages(structuredClone(this.images));
    this.renderHistory();
    return true;
  }

  unlockAllImages() {
    let changed = false;
    for (const img of this.images) {
      if (img.locked) {
        img.locked = false;
        changed = true;
      }
    }
    if (changed) {
      this.onCommitImages(structuredClone(this.images));
      this.renderHistory();
    }
    return changed;
  }

  deleteSelectedItem() {
    if (this.deleteSelectedImage()) return true;
    if (!this.selectedShapeId) return false;
    const before = this.shapes.length;
    this.shapes = this.shapes.filter((s) => s.id !== this.selectedShapeId);
    this.selectedShapeId = null;
    if (this.shapes.length !== before) {
      this.onCommitShapes(structuredClone(this.shapes));
      this.renderHistory();
      return true;
    }
    return false;
  }

  setPaperTemplate(templateId) {
    if (!PAPER_TEMPLATES[templateId]) return;
    this.paperTemplate = templateId;
    this.renderHistory();
  }

  insertAlgorithmPrimitive(kind, color = "#1e293b") {
    const center = this.screenToWorld(this.cssWidth * 0.5, this.cssHeight * 0.5);
    let shape = null;
    if (kind === "array") {
      shape = createArrayPrimitive(center.x, center.y, ["3", "1", "4", "1", "5", "9"], color);
    } else if (kind === "matrix") {
      shape = createMatrixPrimitive(center.x, center.y, 4, 5, color);
    } else if (kind === "graph-node") {
      shape = createGraphNodePrimitive(center.x, center.y, String(this.nextGraphNodeNum++), color);
    }
    if (!shape) return null;
    this.shapes.push(shape);
    this.selectedShapeId = shape.id;
    this.selectedImageId = null;
    this.onCommitShapes(structuredClone(this.shapes));
    this.renderHistory();
    return shape;
  }

  insertTextAt(wx, wy, text, color = "#0f172a") {
    if (!text || !String(text).trim()) return null;
    const shape = createTextPrimitive(wx, wy, String(text), color, 22);
    this.shapes.push(shape);
    this.selectedShapeId = shape.id;
    this.selectedImageId = null;
    this.onCommitShapes(structuredClone(this.shapes));
    this.renderHistory();
    return shape;
  }

  rebuildOverviewIfNeeded() {
    if (!this.overviewDirty) return;
    this.overviewDirty = false;
    if (this.strokes.length === 0) {
      this.overviewBounds = null;
      this.overviewCanvas.width = 0;
      this.overviewCanvas.height = 0;
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of this.strokes) {
      const b = s.bbox || computeStrokeBBox(s.points, (s.width || 4) + 4);
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    const pad = 40;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const worldW = Math.max(1, maxX - minX);
    const worldH = Math.max(1, maxY - minY);

    let scale = Math.min(1, OVERVIEW_MAX_DIM / Math.max(worldW, worldH));
    const estBytes = (worldW * scale) * (worldH * scale) * 4;
    if (estBytes > OVERVIEW_MAX_BYTES) {
      scale *= Math.sqrt(OVERVIEW_MAX_BYTES / estBytes);
    }
    const pw = Math.max(1, Math.ceil(worldW * scale));
    const ph = Math.max(1, Math.ceil(worldH * scale));
    this.overviewCanvas.width = pw;
    this.overviewCanvas.height = ph;

    this.overviewCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.overviewCtx.fillStyle = PAPER_BG;
    this.overviewCtx.fillRect(0, 0, pw, ph);
    this.overviewCtx.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
    for (const s of this.strokes) {
      renderStrokeToContext(this.overviewCtx, s);
    }
    this.overviewBounds = { minX, minY, worldW, worldH, scale };
  }

  /**
   * Backwards-compatible alias for full redraw of history layer.
   */
  render() {
    this.renderHistory();
    this.renderLiveFull();
  }

  /**
   * Redraws Layer 1 (historyCanvas): paper bg, dot grid, pasted images, and visible committed strokes.
   * NEVER called during active pen/highlighter pointermove!
   */
  renderHistory() {
    const ctx = this.historyCtx;
    if (!ctx || !this.cssWidth || !this.cssHeight) return;
    this.historyRenderCount += 1;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const tpl = PAPER_TEMPLATES[this.paperTemplate] || PAPER_TEMPLATES.dot;
    ctx.fillStyle = tpl.bg;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    this.drawPaperPattern(ctx, tpl);

    ctx.save();
    ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
    ctx.scale(this.viewport.zoom, this.viewport.zoom);

    for (const img of this.images) {
      const bmp = this.bitmapCache.get(img.blobId);
      if (bmp) {
        ctx.drawImage(bmp, img.x, img.y, img.width, img.height);
      } else {
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(img.x, img.y, img.width, img.height);
      }
      if (img.id === this.selectedImageId) {
        this.drawImageSelectionBox(ctx, img);
      }
    }

    for (const sh of this.shapes) {
      renderShapeToContext(ctx, sh);
      if (sh.id === this.selectedShapeId) {
        this.drawImageSelectionBox(ctx, getShapeBounds(sh));
      }
    }

    if (this.isGesturing && this.strokes.length > 400) {
      this.rebuildOverviewIfNeeded();
      if (this.overviewBounds) {
        const ob = this.overviewBounds;
        ctx.drawImage(this.overviewCanvas, ob.minX, ob.minY, ob.worldW, ob.worldH);
      }
    } else {
      const viewMinX = -this.viewport.offsetX / this.viewport.zoom - 40;
      const viewMinY = -this.viewport.offsetY / this.viewport.zoom - 40;
      const viewMaxX = (this.cssWidth - this.viewport.offsetX) / this.viewport.zoom + 40;
      const viewMaxY = (this.cssHeight - this.viewport.offsetY) / this.viewport.zoom + 40;

      for (const s of this.strokes) {
        const b = s.bbox;
        if (b && (b.maxX < viewMinX || b.minX > viewMaxX || b.maxY < viewMinY || b.minY > viewMaxY)) {
          continue;
        }
        renderStrokeToContext(ctx, s);
      }
    }

    ctx.restore();
  }

  /**
   * O(1) commit: paints ONLY the newly completed smooth stroke directly onto Layer 1 (historyCanvas)
   * without clearing or re-rendering any previous history strokes.
   */
  appendStrokeToHistoryCanvas(stroke, precomputedOutline = null) {
    const ctx = this.historyCtx;
    if (!ctx || !this.cssWidth || !this.cssHeight) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
    ctx.scale(this.viewport.zoom, this.viewport.zoom);
    renderStrokeToContext(ctx, stroke, { outline: precomputedOutline });
    ctx.restore();
  }

  clearLive() {
    if (!this.ctx || !this.cssWidth || !this.cssHeight) return;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
  }

  scheduleLiveRender() {
    if (this.liveRaf) return;
    this.liveRaf = requestAnimationFrame(() => {
      this.liveRaf = null;
      this.renderLiveFull();
    });
  }

  renderLiveFull() {
    this.clearLive();
    if (this.activeStroke) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.save();
      ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
      ctx.scale(this.viewport.zoom, this.viewport.zoom);
      if (this.activeStroke.tool === "pen") {
        const outline = this.liveFreehand.buildOutline(this.activeStroke.width);
        renderStrokeToContext(ctx, this.activeStroke, { outline });
      } else {
        renderStrokeToContext(ctx, this.activeStroke);
      }
      ctx.restore();
    }
    if (this.activeShape) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.save();
      ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
      ctx.scale(this.viewport.zoom, this.viewport.zoom);
      renderShapeToContext(ctx, this.activeShape);
      ctx.restore();
    }
    this.drawLaserTrail(this.ctx);
  }

  drawPaperPattern(ctx, tpl) {
    if (tpl.id === "blank") return;
    const step = 32 * this.viewport.zoom;
    if (step < 10) return;
    const startX = ((this.viewport.offsetX % step) + step) % step;
    const startY = ((this.viewport.offsetY % step) + step) % step;

    if (tpl.id === "dot" || tpl.id === "chalkboard") {
      ctx.fillStyle = tpl.line;
      for (let x = startX; x < this.cssWidth; x += step) {
        for (let y = startY; y < this.cssHeight; y += step) {
          ctx.fillRect(x, y, 1.5, 1.5);
        }
      }
      return;
    }
    ctx.save();
    ctx.strokeStyle = tpl.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (tpl.id === "grid") {
      for (let x = startX; x < this.cssWidth; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.cssHeight);
      }
    }
    for (let y = startY; y < this.cssHeight; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(this.cssWidth, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawImageSelectionBox(ctx, img) {
    const inv = 1 / this.viewport.zoom;
    ctx.save();
    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 2 * inv;
    ctx.setLineDash([6 * inv, 4 * inv]);
    ctx.strokeRect(img.x, img.y, img.width, img.height);
    ctx.setLineDash([]);
    const hs = 8 * inv;
    ctx.fillStyle = "#ffffff";
    const corners = [
      [img.x, img.y],
      [img.x + img.width, img.y],
      [img.x, img.y + img.height],
      [img.x + img.width, img.y + img.height]
    ];
    for (const [cx, cy] of corners) {
      ctx.fillRect(cx - hs * 0.5, cy - hs * 0.5, hs, hs);
      ctx.strokeRect(cx - hs * 0.5, cy - hs * 0.5, hs, hs);
    }
    ctx.restore();
  }

  drawLaserTrail(ctx) {
    if (this.laserPoints.length === 0) return;
    const now = performance.now();
    const ttl = 850;
    this.laserPoints = this.laserPoints.filter((p) => now - p.t < ttl);
    if (this.laserPoints.length === 0) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 1; i < this.laserPoints.length; i++) {
      const p0 = this.laserPoints[i - 1];
      const p1 = this.laserPoints[i];
      const alpha = Math.max(0, 1 - (now - p1.t) / ttl);
      ctx.strokeStyle = `rgba(239, 68, 68, ${(alpha * 0.85).toFixed(3)})`;
      ctx.lineWidth = 2 + 5 * alpha;
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }
    const tip = this.laserPoints[this.laserPoints.length - 1];
    const tipAlpha = Math.max(0, 1 - (now - tip.t) / ttl);
    ctx.fillStyle = `rgba(239, 68, 68, ${tipAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(tip.sx, tip.sy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (!this.laserRaf) {
      this.laserRaf = requestAnimationFrame(() => {
        this.laserRaf = null;
        this.renderLiveFull();
      });
    }
  }

  bindEvents() {
    const getLocal = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { sx: e.clientX - r.left, sy: e.clientY - r.top };
    };

    this.canvas.addEventListener("pointerdown", (e) => {
      this.onActiveSurface("whiteboard");
      const { sx, sy } = getLocal(e);

      if (e.button === 1 || e.button === 2 || (this.spacePressed && e.button === 0)) {
        e.preventDefault();
        try { this.canvas.setPointerCapture(e.pointerId); } catch {}
        this.panState = {
          pointerId: e.pointerId,
          startSx: sx,
          startSy: sy,
          origX: this.viewport.offsetX,
          origY: this.viewport.offsetY
        };
        this.canvas.style.cursor = "grabbing";
        return;
      }

      if (e.button !== 0) return;

      const toolCfg = this.getToolConfig();
      const worldPt = this.screenToWorld(sx, sy);

      if (toolCfg.tool === "browse") {
        const selected = this.images.find((i) => i.id === this.selectedImageId);
        const handle = hitTestImageHandle(selected, worldPt.x, worldPt.y, 12 / this.viewport.zoom);
        if (selected && handle) {
          try { this.canvas.setPointerCapture(e.pointerId); } catch {}
          this.imageDragState = {
            pointerId: e.pointerId,
            mode: "resize",
            handle,
            imageId: selected.id,
            startWorld: worldPt,
            origin: { x: selected.x, y: selected.y, width: selected.width, height: selected.height }
          };
          return;
        }
        const selectedShape = this.shapes.find((s) => s.id === this.selectedShapeId);
        const shapeHandle = selectedShape
          ? hitTestImageHandle(getShapeBounds(selectedShape), worldPt.x, worldPt.y, 12 / this.viewport.zoom)
          : null;
        if (selectedShape && shapeHandle) {
          try { this.canvas.setPointerCapture(e.pointerId); } catch {}
          this.shapeDragState = {
            pointerId: e.pointerId,
            mode: "resize",
            handle: shapeHandle,
            shapeId: selectedShape.id,
            startWorld: worldPt,
            origin: structuredClone(selectedShape)
          };
          return;
        }
        const hitImg = hitTestImage(this.images, worldPt.x, worldPt.y);
        const hitSh = hitImg ? null : hitTestShape(this.shapes, worldPt.x, worldPt.y);
        this.selectedImageId = hitImg ? hitImg.id : null;
        this.selectedShapeId = hitSh ? hitSh.id : null;
        if (hitImg) {
          try { this.canvas.setPointerCapture(e.pointerId); } catch {}
          this.imageDragState = {
            pointerId: e.pointerId,
            mode: "move",
            imageId: hitImg.id,
            startWorld: worldPt,
            origin: { x: hitImg.x, y: hitImg.y, width: hitImg.width, height: hitImg.height }
          };
        } else if (hitSh) {
          try { this.canvas.setPointerCapture(e.pointerId); } catch {}
          this.shapeDragState = {
            pointerId: e.pointerId,
            mode: "move",
            shapeId: hitSh.id,
            startWorld: worldPt,
            origin: structuredClone(hitSh)
          };
        }
        this.renderHistory();
        return;
      }

      this.selectedImageId = null;
      this.selectedShapeId = null;

      if (toolCfg.tool === "text") {
        const text = typeof window.prompt === "function" ? window.prompt("输入白板文字标注：", "") : "示例文字";
        if (text && text.trim()) {
          this.insertTextAt(worldPt.x, worldPt.y, text.trim(), toolCfg.color);
        }
        return;
      }

      if (SHAPE_DRAW_TOOLS.has(toolCfg.tool)) {
        try { this.canvas.setPointerCapture(e.pointerId); } catch {}
        this.activeShape = {
          id: `sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: toolCfg.tool,
          pointerId: e.pointerId,
          startX: worldPt.x,
          startY: worldPt.y,
          x: worldPt.x,
          y: worldPt.y,
          x2: worldPt.x,
          y2: worldPt.y,
          width: 0,
          height: 0,
          color: toolCfg.color,
          strokeWidth: Math.max(2, toolCfg.width * 0.7),
          rough: true
        };
        this.renderLiveFull();
        return;
      }
      const started = this.guard.begin(e);
      if (!started) return;
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}

      if (toolCfg.tool === "laser") {
        this.laserPoints.push({ sx, sy, t: performance.now() });
        this.renderLiveFull();
        return;
      }

      if (toolCfg.tool === "eraser") {
        this.eraserPrev = worldPt;
        this.eraserDirty = false;
        this.eraseWorldSegment(worldPt.x, worldPt.y, worldPt.x, worldPt.y, toolCfg.eraserRadius / this.viewport.zoom);
        return;
      }

      const firstPt = { x: worldPt.x, y: worldPt.y, pressure: started.pressure };
      this.activeStroke = {
        id: `wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: toolCfg.tool,
        color: toolCfg.color,
        width: toolCfg.width,
        alpha: toolCfg.tool === "highlighter" ? 0.36 : 1,
        points: [firstPt]
      };

      if (this.activeStroke.tool === "pen") {
        this.liveFreehand.begin(firstPt, this.activeStroke.width);
      } else {
        this.liveFreehand.clear();
      }
      this.renderLiveFull();
    });

    this.canvas.addEventListener("pointermove", (e) => {
      const { sx, sy } = getLocal(e);

      if (this.panState && e.pointerId === this.panState.pointerId) {
        this.viewport.offsetX = this.panState.origX + (sx - this.panState.startSx);
        this.viewport.offsetY = this.panState.origY + (sy - this.panState.startSy);
        this.markGesture();
        this.onViewportChange({ ...this.viewport });
        this.renderHistory();
        return;
      }

      if (this.shapeDragState && e.pointerId === this.shapeDragState.pointerId) {
        const worldPt = this.screenToWorld(sx, sy);
        const dx = worldPt.x - this.shapeDragState.startWorld.x;
        const dy = worldPt.y - this.shapeDragState.startWorld.y;
        const sh = this.shapes.find((s) => s.id === this.shapeDragState.shapeId);
        if (sh) {
          if (this.shapeDragState.mode === "move") {
            moveShapeBy(sh, this.shapeDragState.origin, dx, dy);
          } else {
            resizeShapeByHandle(sh, this.shapeDragState.origin, this.shapeDragState.handle, dx, dy);
          }
          this.renderHistory();
        }
        return;
      }

      if (this.activeShape && e.pointerId === this.activeShape.pointerId) {
        const worldPt = this.screenToWorld(sx, sy);
        const sh = this.activeShape;
        if (sh.type === "line" || sh.type === "arrow") {
          sh.x2 = worldPt.x;
          sh.y2 = worldPt.y;
          if (e.shiftKey) {
            const dx = sh.x2 - sh.x;
            const dy = sh.y2 - sh.y;
            const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            const len = Math.hypot(dx, dy);
            sh.x2 = sh.x + Math.cos(angle) * len;
            sh.y2 = sh.y + Math.sin(angle) * len;
          }
        } else {
          let dx = worldPt.x - sh.startX;
          let dy = worldPt.y - sh.startY;
          if (e.shiftKey) {
            const side = Math.max(Math.abs(dx), Math.abs(dy));
            dx = Math.sign(dx || 1) * side;
            dy = Math.sign(dy || 1) * side;
          }
          sh.x = dx >= 0 ? sh.startX : sh.startX + dx;
          sh.y = dy >= 0 ? sh.startY : sh.startY + dy;
          sh.width = Math.abs(dx);
          sh.height = Math.abs(dy);
        }
        this.scheduleLiveRender();
        return;
      }

      if (this.imageDragState && e.pointerId === this.imageDragState.pointerId) {
        const worldPt = this.screenToWorld(sx, sy);
        const dx = worldPt.x - this.imageDragState.startWorld.x;
        const dy = worldPt.y - this.imageDragState.startWorld.y;
        const img = this.images.find((i) => i.id === this.imageDragState.imageId);
        if (img) {
          if (this.imageDragState.mode === "move") {
            img.x = this.imageDragState.origin.x + dx;
            img.y = this.imageDragState.origin.y + dy;
          } else {
            const next = computeResizedImageRect(this.imageDragState.origin, this.imageDragState.handle, dx, dy);
            img.x = next.x;
            img.y = next.y;
            img.width = next.width;
            img.height = next.height;
          }
          this.renderHistory();
        }
        return;
      }

      const accepted = this.guard.acceptMove(e);
      if (!accepted) return;

      const toolCfg = this.getToolConfig();
      if (toolCfg.tool === "laser") {
        this.laserPoints.push({ sx, sy, t: performance.now() });
        this.renderLiveFull();
        return;
      }

      if (toolCfg.tool === "eraser" && this.eraserPrev) {
        const worldPt = this.screenToWorld(sx, sy);
        this.eraseWorldSegment(
          this.eraserPrev.x,
          this.eraserPrev.y,
          worldPt.x,
          worldPt.y,
          toolCfg.eraserRadius / this.viewport.zoom
        );
        this.eraserPrev = worldPt;
        return;
      }

      if (!this.activeStroke) return;
      const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
      const list = coalesced.length > 0 ? coalesced : [e];
      const isPen = this.activeStroke.tool === "pen";
      for (const ce of list) {
        const lp = getLocal(ce);
        const wp = this.screenToWorld(lp.sx, lp.sy);
        const p = this.guard.resolvePressure(ce.pressure, accepted.pointerType, false);
        this.guard.lastValidPressure = p;
        const pt = { x: wp.x, y: wp.y, pressure: p };
        this.activeStroke.points.push(pt);
        if (isPen) {
          this.liveFreehand.pushSample(pt);
        }
      }

      // Fast path: rAF-coalesced single-stroke render on liveCanvas, ZERO historyCanvas redraw!
      this.scheduleLiveRender();
    });

    const handleEnd = (e, isCancel) => {
      if (this.panState && e.pointerId === this.panState.pointerId) {
        this.panState = null;
        this.canvas.style.cursor = this.spacePressed ? "grab" : "crosshair";
        return;
      }
      if (this.imageDragState && e.pointerId === this.imageDragState.pointerId) {
        this.imageDragState = null;
        this.onCommitImages(structuredClone(this.images));
        return;
      }
      if (this.shapeDragState && e.pointerId === this.shapeDragState.pointerId) {
        this.shapeDragState = null;
        this.onCommitShapes(structuredClone(this.shapes));
        return;
      }
      if (this.activeShape && e.pointerId === this.activeShape.pointerId) {
        const sh = this.activeShape;
        this.activeShape = null;
        delete sh.pointerId;
        delete sh.startX;
        delete sh.startY;
        const b = getShapeBounds(sh);
        if (b.width >= 6 || b.height >= 6) {
          this.shapes.push(sh);
          this.selectedShapeId = sh.id;
          this.renderHistory();
          this.onCommitShapes(structuredClone(this.shapes));
        }
        this.clearLive();
        return;
      }

      const ended = this.guard.end(e, isCancel);
      if (!ended.matched) return;

      if (this.eraserPrev) {
        this.eraserPrev = null;
        if (this.eraserDirty) {
          this.eraserDirty = false;
          this.overviewDirty = true;
          this.onCommitStrokes(structuredClone(this.strokes));
        }
        return;
      }

      if (this.activeStroke) {
        if (this.liveRaf) {
          cancelAnimationFrame(this.liveRaf);
          this.liveRaf = null;
        }
        const stroke = this.activeStroke;
        const finalOutline = stroke.tool === "pen" ? this.liveFreehand.buildOutline(stroke.width) : null;
        this.activeStroke = null;
        this.liveFreehand.clear();

        if (!isCancel || stroke.points.length >= 2) {
          stroke.bbox = computeStrokeBBox(stroke.points, (stroke.width || 4) * 0.6 + 2);
          if (finalOutline && finalOutline.length >= 3) {
            cacheStrokeOutline(stroke, finalOutline);
          }
          this.strokes.push(stroke);
          this.overviewDirty = true;
          // O(1) append onto historyCanvas instead of full visible-history redraw!
          this.appendStrokeToHistoryCanvas(stroke, finalOutline);
          this.clearLive();
          this.onCommitStrokes(structuredClone(this.strokes));
        } else {
          this.clearLive();
        }
      }
    };

    this.canvas.addEventListener("pointerup", (e) => handleEnd(e, false));
    this.canvas.addEventListener("pointercancel", (e) => handleEnd(e, true));
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const { sx, sy } = getLocal(e);
      if (e.ctrlKey || e.metaKey) {
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.setZoom(this.viewport.zoom * factor, sx, sy);
      } else {
        this.viewport.offsetX -= e.deltaX;
        this.viewport.offsetY -= e.deltaY;
        this.markGesture();
        this.onViewportChange({ ...this.viewport });
        this.renderHistory();
      }
    }, { passive: false });
  }

  eraseWorldSegment(x1, y1, x2, y2, radius) {
    const hitIds = hitTestStrokesBySegment(this.strokes, x1, y1, x2, y2, radius);
    if (hitIds.length === 0) return;
    const hitSet = new Set(hitIds);
    this.strokes = this.strokes.filter((s) => !hitSet.has(s.id));
    this.eraserDirty = true;
    this.overviewDirty = true;
    this.renderHistory();
  }

  destroy() {
    this.ro.disconnect();
    if (this.liveRaf) cancelAnimationFrame(this.liveRaf);
    if (this.laserRaf) cancelAnimationFrame(this.laserRaf);
    clearTimeout(this.gestureTimer);
    this.bitmapCache.clear();
    this.historyCanvas.remove();
    this.canvas.remove();
  }
}

function blobToImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}
