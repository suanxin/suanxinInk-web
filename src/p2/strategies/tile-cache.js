// SPDX-License-Identifier: Apache-2.0

import { P2 } from "../config.js";
import { drawActiveOnTop, drawVisibleScreenRect, drawLowResViewport, countVisibleInScreenRects, fullScreenRect } from "./common.js";
import { fillPaper, fillPaperRect, drawFlatStroke } from "../draw.js";
import { cloneViewport, intersectRect, mapViewportRect, subtractRect, visibleWorldRect } from "../viewport.js";
import { boundsIntersect } from "../scene.js";

function tileRangeForWorldRect(rect, tileWorld) {
  return {
    tx0: Math.floor(rect.left / tileWorld),
    tx1: Math.ceil(rect.right / tileWorld) - 1,
    ty0: Math.floor(rect.top / tileWorld),
    ty1: Math.ceil(rect.bottom / tileWorld) - 1
  };
}

/** C: world-space tiles at the current zoom; pan reuses tiles, zoom previews the previous level. */
export class TileCacheStrategy {
  constructor({ canvas, ctx, scene, width, height, dpr }) {
    this.name = "C";
    this.canvas = canvas;
    this.ctx = ctx;
    this.scene = scene;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.tileCss = P2.tileCss;
    this.padCss = P2.tilePadCss;
    this.maxBytes = P2.tileCacheBytes;
    this.levels = new Map();
    this.currentLevel = null;
    this.currentLevelKey = null;
    this.gestureWasActive = false;
    this.gesturePreviewLevel = null;
    this.gesturePreviewLevelKey = null;
    this.gesturePreviewViewport = null;
    this.previewMode = false;
    this.currentViewport = null;
    this.tick = 0;
    this.totalBytes = 0;
    this.tilesCreated = 0;
    this.evictions = 0;
    this.previewFrames = 0;
    this.fullRestores = 0;
    this.lastRestoreMs = 0;
    this.previewCanvas = document.createElement("canvas");
    this.previewCanvas.width = Math.max(1, Math.round(canvas.width * P2.previewScale));
    this.previewCanvas.height = Math.max(1, Math.round(canvas.height * P2.previewScale));
    this.previewCtx = this.previewCanvas.getContext("2d", { alpha: false });
    this.preview = { canvas: this.previewCanvas, ctx: this.previewCtx, scale: P2.previewScale };
    this.lowResPreviewFrames = 0;
    this.tilePx = Math.max(1, Math.round(this.tileCss * dpr));
    this.padPx = Math.max(0, Math.round(this.padCss * dpr));
  }

  zoomKey(zoom) {
    return Math.max(0.0001, Math.round(zoom * 1000000) / 1000000);
  }

  ensureLevel(zoom) {
    const key = this.zoomKey(zoom);
    let level = this.levels.get(key);
    if (!level) {
      const tileWorld = this.tileCss / zoom;
      const scale = this.tilePx / tileWorld;
      level = {
        key,
        zoom,
        tileWorld,
        scale,
        padWorld: this.padPx / scale,
        tiles: new Map(),
        bytes: 0,
        lastUsed: ++this.tick
      };
      this.levels.set(key, level);
    }
    level.lastUsed = ++this.tick;
    return level;
  }

  pruneLevels() {
    if (this.levels.size <= P2.tileMaxLevels) return;
    const candidates = [...this.levels.values()]
      .filter((level) => level !== this.currentLevel)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    while (this.levels.size > P2.tileMaxLevels && candidates.length) {
      const level = candidates.shift();
      this.removeLevel(level);
    }
  }

  removeLevel(level) {
    for (const tile of level.tiles.values()) {
      this.totalBytes -= tile.bytes;
      tile.canvas.width = 0;
      tile.canvas.height = 0;
    }
    level.tiles.clear();
    this.levels.delete(level.key);
    if (this.gesturePreviewLevel === level) {
      this.gesturePreviewLevel = null;
      this.gesturePreviewLevelKey = null;
    }
  }

  activateLevel(viewport) {
    const level = this.ensureLevel(viewport.zoom);
    this.currentLevel = level;
    this.currentLevelKey = level.key;
    this.pruneLevels();
    return level;
  }

  visibleTileRange(level, viewport) {
    return tileRangeForWorldRect(visibleWorldRect(viewport, this.width, this.height), level.tileWorld);
  }

  getOrCreateTile(level, tx, ty, dynamicStrokes) {
    const key = tx + "," + ty;
    let tile = level.tiles.get(key);
    if (tile) {
      tile.lastUsed = ++this.tick;
      return tile;
    }
    const size = this.tilePx + 2 * this.padPx;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const left = tx * level.tileWorld;
    const top = ty * level.tileWorld;
    tile = {
      tx,
      ty,
      left,
      top,
      canvas,
      ctx,
      lastUsed: ++this.tick,
      bytes: canvas.width * canvas.height * 4
    };
    level.tiles.set(key, tile);
    level.bytes += tile.bytes;
    this.totalBytes += tile.bytes;
    this.tilesCreated += 1;
    this.rasterizeTile(level, tile, dynamicStrokes);
    return tile;
  }

  rasterizeTile(level, tile, dynamicStrokes) {
    const ctx = tile.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, tile.canvas.width, tile.canvas.height);
    const padded = {
      left: tile.left - level.padWorld,
      top: tile.top - level.padWorld,
      right: tile.left + level.tileWorld + level.padWorld,
      bottom: tile.top + level.tileWorld + level.padWorld
    };
    ctx.setTransform(
      level.scale, 0, 0, level.scale,
      -padded.left * level.scale,
      -padded.top * level.scale
    );
    const ids = this.scene.grid.query(padded);
    for (let index = 0; index < ids.length; index++) drawFlatStroke(ctx, this.scene.strokes[ids[index]]);
    for (let index = 0; index < dynamicStrokes.length; index++) {
      const stroke = dynamicStrokes[index];
      if (boundsIntersect(stroke.bounds, padded)) drawFlatStroke(ctx, stroke);
    }
  }

  ensureVisibleTiles(level, viewport, dynamicStrokes) {
    const range = this.visibleTileRange(level, viewport);
    const protectedTiles = new Set();
    let count = 0;
    for (let ty = range.ty0; ty <= range.ty1; ty++) {
      for (let tx = range.tx0; tx <= range.tx1; tx++) {
        const tile = this.getOrCreateTile(level, tx, ty, dynamicStrokes);
        protectedTiles.add(tile);
        count += 1;
      }
    }
    this.evictIfNeeded(protectedTiles);
    return count;
  }

  evictIfNeeded(protectedTiles) {
    if (this.totalBytes <= this.maxBytes) return;
    const candidates = [];
    for (const level of this.levels.values()) {
      for (const tile of level.tiles.values()) {
        if (!protectedTiles.has(tile)) candidates.push({ level, tile });
      }
    }
    candidates.sort((a, b) => a.tile.lastUsed - b.tile.lastUsed);
    for (const candidate of candidates) {
      if (this.totalBytes <= this.maxBytes) break;
      const { level, tile } = candidate;
      if (!level.tiles.has(tile.tx + "," + tile.ty)) continue;
      level.tiles.delete(tile.tx + "," + tile.ty);
      level.bytes -= tile.bytes;
      this.totalBytes -= tile.bytes;
      tile.canvas.width = 0;
      tile.canvas.height = 0;
      this.evictions += 1;
    }
  }

  drawTile(ctx, tile, level, viewport) {
    const left = tile.left;
    const top = tile.top;
    const destX = (left - viewport.cx) * viewport.zoom * this.dpr + this.width * this.dpr / 2;
    const destY = (top - viewport.cy) * viewport.zoom * this.dpr + this.height * this.dpr / 2;
    const destW = level.tileWorld * viewport.zoom * this.dpr;
    const destH = destW;
    ctx.drawImage(
      tile.canvas, this.padPx, this.padPx, this.tilePx, this.tilePx,
      destX, destY, destW, destH
    );
  }

  drawCurrentLevel(viewport, dynamicStrokes) {
    const level = this.currentLevel;
    this.ensureVisibleTiles(level, viewport, dynamicStrokes);
    const range = this.visibleTileRange(level, viewport);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    for (let ty = range.ty0; ty <= range.ty1; ty++) {
      for (let tx = range.tx0; tx <= range.tx1; tx++) {
        const tile = level.tiles.get(tx + "," + ty);
        if (!tile) continue;
        tile.lastUsed = ++this.tick;
        this.drawTile(ctx, tile, level, viewport);
      }
    }
    ctx.restore();
  }

  drawPreview(viewport, dynamicStrokes) {
    const level = this.gesturePreviewLevel || this.currentLevel;
    const previewViewport = this.gesturePreviewViewport || viewport;
    const full = fullScreenRect(this.width, this.height);
    const ctx = this.ctx;
    fillPaper(ctx, this.canvas);
    const mapped = mapViewportRect(previewViewport, viewport, this.width, this.height);
    const covered = intersectRect(mapped, full);
    const strips = subtractRect(full, mapped);
    const stripStrokes = countVisibleInScreenRects(this.scene, dynamicStrokes, viewport, this.width, this.height, strips);
    if (stripStrokes >= P2.previewFallbackThreshold) {
      drawLowResViewport(ctx, this.canvas, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, this.preview);
      this.lowResPreviewFrames += 1;
      return;
    }
    if (covered) {
      for (const strip of subtractRect(full, mapped)) {
        fillPaperRect(ctx, strip, this.dpr);
        drawVisibleScreenRect(ctx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, strip);
      }
    } else {
      drawVisibleScreenRect(ctx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, full);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";
    const range = this.visibleTileRange(level, viewport);
    for (let ty = range.ty0; ty <= range.ty1; ty++) {
      for (let tx = range.tx0; tx <= range.tx1; tx++) {
        const tile = level.tiles.get(tx + "," + ty);
        if (!tile) continue;
        tile.lastUsed = ++this.tick;
        this.drawTile(ctx, tile, level, viewport);
      }
    }
    ctx.restore();
  }

  render(viewport, active, dynamicStrokes, gestureActive) {
    if (gestureActive && !this.gestureWasActive) {
      this.gesturePreviewLevel = this.currentLevel;
      this.gesturePreviewLevelKey = this.currentLevelKey;
      this.gesturePreviewViewport = this.currentViewport ? cloneViewport(this.currentViewport) : cloneViewport(viewport);
      if (this.gesturePreviewLevel) this.ensureVisibleTiles(this.gesturePreviewLevel, this.gesturePreviewViewport, dynamicStrokes);
    }
    let preview = false;
    if (!gestureActive) {
      if (!this.currentLevel || Math.abs(this.currentLevel.zoom - viewport.zoom) > 1e-3) this.activateLevel(viewport);
      fillPaper(this.ctx, this.canvas);
      this.drawCurrentLevel(viewport, dynamicStrokes);
      this.previewMode = false;
    } else if (this.currentLevel && Math.abs(this.currentLevel.zoom - viewport.zoom) <= 1e-3) {
      fillPaper(this.ctx, this.canvas);
      this.drawCurrentLevel(viewport, dynamicStrokes);
      this.previewMode = false;
      this.gesturePreviewLevel = this.currentLevel;
      this.gesturePreviewLevelKey = this.currentLevelKey;
      this.gesturePreviewViewport = cloneViewport(viewport);
    } else {
      this.drawPreview(viewport, dynamicStrokes);
      this.previewMode = true;
      preview = true;
      this.previewFrames += 1;
    }
    drawActiveOnTop(this.ctx, active, viewport, this.width, this.height, this.dpr);
    this.gestureWasActive = gestureActive;
    this.currentViewport = cloneViewport(viewport);
    return preview;
  }

  addDynamicStroke(stroke, viewport) {
    if (this.previewMode || !this.currentLevel) return;
    const level = this.currentLevel;
    if (Math.abs(level.zoom - viewport.zoom) > 1e-3) return;
    const padded = {
      left: stroke.bounds.left - level.padWorld,
      top: stroke.bounds.top - level.padWorld,
      right: stroke.bounds.right + level.padWorld,
      bottom: stroke.bounds.bottom + level.padWorld
    };
    const range = tileRangeForWorldRect(padded, level.tileWorld);
    for (let ty = range.ty0; ty <= range.ty1; ty++) {
      for (let tx = range.tx0; tx <= range.tx1; tx++) {
        const tile = level.tiles.get(tx + "," + ty);
        if (!tile) continue;
        const ctx = tile.ctx;
        ctx.save();
        ctx.setTransform(
          level.scale, 0, 0, level.scale,
          -(tile.left - level.padWorld) * level.scale,
          -(tile.top - level.padWorld) * level.scale
        );
        drawFlatStroke(ctx, stroke);
        ctx.restore();
      }
    }
  }

  finishInteraction(viewport, dynamicStrokes = []) {
    const startedAt = performance.now();
    const needsRestore = this.previewMode || !this.currentLevel || Math.abs(this.currentLevel.zoom - viewport.zoom) > 1e-3;
    if (needsRestore) {
      this.activateLevel(viewport);
      this.ensureVisibleTiles(this.currentLevel, viewport, dynamicStrokes);
      this.fullRestores += 1;
    }
    this.previewMode = false;
    this.gestureWasActive = false;
    this.gesturePreviewLevel = null;
    this.gesturePreviewLevelKey = null;
    this.gesturePreviewViewport = null;
    this.lastRestoreMs = performance.now() - startedAt;
    return { ms: this.lastRestoreMs, rebuilt: needsRestore };
  }

  getStats() {
    let tileCount = 0;
    for (const level of this.levels.values()) tileCount += level.tiles.size;
    return {
      strategy: "C",
      cacheBytesEstimate: this.totalBytes,
      tileCount,
      levelCount: this.levels.size,
      currentLevelZoom: this.currentLevel ? this.currentLevel.zoom : null,
      tilesCreated: this.tilesCreated,
      evictions: this.evictions,
      previewFrames: this.previewFrames,
      lowResPreviewFrames: this.lowResPreviewFrames,
      fullRestores: this.fullRestores,
      lastRestoreMs: this.lastRestoreMs,
      cacheOverCap: this.totalBytes > this.maxBytes
    };
  }

  dispose() {
    for (const level of this.levels.values()) {
      for (const tile of level.tiles.values()) {
        tile.canvas.width = 0;
        tile.canvas.height = 0;
      }
      level.tiles.clear();
    }
    this.levels.clear();
    this.totalBytes = 0;
    this.currentLevel = null;
  }
}