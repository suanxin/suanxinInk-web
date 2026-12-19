// SPDX-License-Identifier: Apache-2.0

import { P2 } from "../config.js";
import { drawActiveOnTop, drawVisibleScreenRect, fullScreenRect } from "./common.js";
import { fillPaper, drawFlatStroke } from "../draw.js";
import { cloneViewport, intersectRect, visibleWorldRect } from "../viewport.js";
import { boundsIntersect } from "../scene.js";

function tileRangeForWorldRect(rect, tileWorld) {
  return {
    tx0: Math.floor(rect.left / tileWorld),
    tx1: Math.ceil(rect.right / tileWorld) - 1,
    ty0: Math.floor(rect.top / tileWorld),
    ty1: Math.ceil(rect.bottom / tileWorld) - 1
  };
}

function computeSceneBounds(strokes, margin = 16) {
  if (!strokes || strokes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < strokes.length; i++) {
    const b = strokes[i].bounds;
    if (!b) continue;
    if (b.left < left) left = b.left;
    if (b.top < top) top = b.top;
    if (b.right > right) right = b.right;
    if (b.bottom > bottom) bottom = b.bottom;
  }
  if (!Number.isFinite(left)) return null;
  return {
    left: left - margin,
    top: top - margin,
    right: right + margin,
    bottom: bottom + margin
  };
}

function rectContains(outer, inner) {
  return inner.left >= outer.left && inner.right <= outer.right &&
    inner.top >= outer.top && inner.bottom <= outer.bottom;
}

/**
 * D (P2.2): Full-Coverage Progressive Tile Pyramid.
 *
 * Layer 0 (Bottom): World Overview Bitmap covering 100% of scene.strokes bounds at
 *   coarse resolution (auto-fitted within cache cap). Guarantees ZERO blank-paper
 *   holes during pan, zoom, pan+zoom, rapid reversal, jumps, cache eviction, resize,
 *   DPR changes, or progressive HD restore.
 * Layer 1 (Middle): Best-matching cached opaque tiles from other zoom levels
 *   (drawn cleanly over Layer 0 without double-draw halos).
 * Layer 2 (Top): Crisp opaque current-zoom tiles, built synchronously on cold start
 *   and progressively (center-first, budgeted per rAF) after viewport changes.
 *
 * Input-first preemption: live pen writing (active != null) pauses background HD
 * tile rasterization while Layer 0 + Layer 1 keep 100% of ink visible.
 */
export class ProgressiveTileCacheStrategy {
  constructor({
    canvas, ctx, scene, width, height, dpr,
    maxBytes, tileCss, maxLevels, tileBudgetIdle,
    pauseRestoreWhileWriting, overviewMaxDim
  }) {
    this.name = "D";
    this.canvas = canvas;
    this.ctx = ctx;
    this.scene = scene;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.tileCss = tileCss || P2.tileCss;
    this.padCss = P2.tilePadCss;
    this.maxBytes = maxBytes ?? P2.tileCacheBytes;
    this.maxLevels = maxLevels ?? 4;
    this.tileBudgetIdle = tileBudgetIdle ?? 1;
    this.pauseRestoreWhileWriting = pauseRestoreWhileWriting ?? true;
    this.overviewMaxDim = overviewMaxDim ?? 2048;

    this.levels = new Map();
    this.currentLevel = null;
    this.currentLevelKey = null;
    this.previewMode = false;
    this.gestureWasActive = false;
    this.currentViewport = null;

    this.overview = null;
    this.overviewBuildMs = 0;
    this.outsideOverviewStrokes = [];

    this.tick = 0;
    this.totalBytes = 0;
    this.tilesCreated = 0;
    this.evictions = 0;
    this.previewFrames = 0;
    this.fullRestores = 0;
    this.lastRestoreMs = 0;
    this.cancelledRestores = 0;
    this.deferredTilesRemaining = 0;
    this.pyramidFallbacks = 0;
    this.overviewBlits = 0;
    this.lastVectorStrokesDrawn = 0;
    this.lastTileBlits = 0;
    this.lastCacheReuseRatio = 0;
    this.totalVectorStrokesDrawn = 0;
    this.totalTileBlits = 0;

    this.tilePx = Math.max(1, Math.round(this.tileCss * dpr));
    this.padPx = Math.max(0, Math.round(this.padCss * dpr));
  }

  ensureOverview(dynamicStrokes = []) {
    if (this.overview) return this.overview;
    const bounds = computeSceneBounds(this.scene.strokes, 24);
    if (!bounds) return null;

    const startedAt = performance.now();
    const worldW = Math.max(1, bounds.right - bounds.left);
    const worldH = Math.max(1, bounds.bottom - bounds.top);

    // Cap overview dimensions both by overviewMaxDim and by <= 30% of maxBytes
    const maxBudgetPixels = Math.max(65536, Math.floor((this.maxBytes * 0.30) / 4));
    const aspect = worldW / worldH;
    const budgetMaxW = Math.floor(Math.sqrt(maxBudgetPixels * aspect));
    const budgetMaxH = Math.floor(Math.sqrt(maxBudgetPixels / aspect));

    let scale = Math.min(
      0.5,
      this.overviewMaxDim / worldW,
      this.overviewMaxDim / worldH,
      budgetMaxW / worldW,
      budgetMaxH / worldH
    );
    scale = Math.max(0.05, scale);

    const pixelW = Math.max(1, Math.ceil(worldW * scale));
    const pixelH = Math.max(1, Math.ceil(worldH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = pixelW;
    canvas.height = pixelH;
    const ctx = canvas.getContext("2d", { alpha: false });
    fillPaper(ctx, canvas);

    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, -bounds.left * scale, -bounds.top * scale);
    const strokes = this.scene.strokes;
    for (let i = 0; i < strokes.length; i++) {
      drawFlatStroke(ctx, strokes[i]);
    }
    this.outsideOverviewStrokes = [];
    for (let i = 0; i < dynamicStrokes.length; i++) {
      const s = dynamicStrokes[i];
      if (s.bounds && rectContains(bounds, s.bounds)) {
        drawFlatStroke(ctx, s);
      } else {
        this.outsideOverviewStrokes.push(s);
      }
    }
    ctx.restore();

    const bytes = pixelW * pixelH * 4;
    this.overview = { canvas, ctx, bounds, worldW, worldH, scale, pixelW, pixelH, bytes };
    this.totalBytes += bytes;
    this.overviewBuildMs = performance.now() - startedAt;
    return this.overview;
  }

  drawOverview(ctx, viewport) {
    const ov = this.overview;
    if (!ov) return false;
    const destX = (ov.bounds.left - viewport.cx) * viewport.zoom * this.dpr + this.width * this.dpr / 2;
    const destY = (ov.bounds.top - viewport.cy) * viewport.zoom * this.dpr + this.height * this.dpr / 2;
    const destW = ov.worldW * viewport.zoom * this.dpr;
    const destH = ov.worldH * viewport.zoom * this.dpr;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";
    ctx.drawImage(ov.canvas, 0, 0, ov.pixelW, ov.pixelH, destX, destY, destW, destH);
    ctx.restore();
    this.overviewBlits += 1;
    return true;
  }

  drawOutsideOverviewStrokes(ctx, viewport) {
    if (this.outsideOverviewStrokes.length === 0) return 0;
    const visWorld = visibleWorldRect(viewport, this.width, this.height);
    let drawn = 0;
    ctx.save();
    const s = viewport.zoom * this.dpr;
    ctx.setTransform(
      s, 0, 0, s,
      (this.width / 2 - viewport.cx * viewport.zoom) * this.dpr,
      (this.height / 2 - viewport.cy * viewport.zoom) * this.dpr
    );
    for (let i = 0; i < this.outsideOverviewStrokes.length; i++) {
      const stroke = this.outsideOverviewStrokes[i];
      if (boundsIntersect(stroke.bounds, visWorld)) {
        drawFlatStroke(ctx, stroke);
        drawn += 1;
      }
    }
    ctx.restore();
    return drawn;
  }

  resize(width, height, dpr) {
    const dprChanged = Math.abs(dpr - this.dpr) > 1e-4;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    if (dprChanged) {
      // Keep world-space overview (DPR-independent), clear only DPR-dependent zoom tiles
      for (const level of this.levels.values()) {
        for (const tile of level.tiles.values()) {
          this.totalBytes -= tile.bytes;
          tile.canvas.width = 0;
          tile.canvas.height = 0;
        }
        level.tiles.clear();
      }
      this.levels.clear();
      this.currentLevel = null;
      this.currentLevelKey = null;
      this.deferredTilesRemaining = 0;
      this.tilePx = Math.max(1, Math.round(this.tileCss * dpr));
      this.padPx = Math.max(0, Math.round(this.padCss * dpr));
    }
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
    if (this.levels.size <= this.maxLevels) return;
    const candidates = [...this.levels.values()]
      .filter((level) => level !== this.currentLevel)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    while (this.levels.size > this.maxLevels && candidates.length) {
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

  createTile(level, tx, ty, dynamicStrokes) {
    const size = this.tilePx + 2 * this.padPx;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    // Opaque paper-backed tile prevents double-draw alpha halos over overview/fallback layers
    const ctx = canvas.getContext("2d", { alpha: false });
    const left = tx * level.tileWorld;
    const top = ty * level.tileWorld;
    const tile = {
      tx,
      ty,
      left,
      top,
      canvas,
      ctx,
      lastUsed: ++this.tick,
      bytes: canvas.width * canvas.height * 4
    };
    level.tiles.set(tx + "," + ty, tile);
    level.bytes += tile.bytes;
    this.totalBytes += tile.bytes;
    this.tilesCreated += 1;
    const strokesDrawn = this.rasterizeTile(level, tile, dynamicStrokes);
    return { tile, strokesDrawn };
  }

  rasterizeTile(level, tile, dynamicStrokes) {
    const ctx = tile.ctx;
    fillPaper(ctx, tile.canvas);
    const padded = {
      left: tile.left - level.padWorld,
      top: tile.top - level.padWorld,
      right: tile.left + level.tileWorld + level.padWorld,
      bottom: tile.top + level.tileWorld + level.padWorld
    };
    ctx.save();
    ctx.setTransform(
      level.scale, 0, 0, level.scale,
      -padded.left * level.scale,
      -padded.top * level.scale
    );
    const ids = this.scene.grid.query(padded);
    for (let index = 0; index < ids.length; index++) drawFlatStroke(ctx, this.scene.strokes[ids[index]]);
    let dyn = 0;
    for (let index = 0; index < dynamicStrokes.length; index++) {
      const stroke = dynamicStrokes[index];
      if (boundsIntersect(stroke.bounds, padded)) {
        drawFlatStroke(ctx, stroke);
        dyn += 1;
      }
    }
    ctx.restore();
    return ids.length + dyn;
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
      const key = tile.tx + "," + tile.ty;
      if (!level.tiles.has(key)) continue;
      level.tiles.delete(key);
      level.bytes -= tile.bytes;
      this.totalBytes -= tile.bytes;
      tile.canvas.width = 0;
      tile.canvas.height = 0;
      this.evictions += 1;
    }
  }

  drawTile(ctx, tile, level, viewport, sx = 0, sy = 0, sw = level.tileWorld, sh = level.tileWorld) {
    const srcX = this.padPx + (sx / level.tileWorld) * this.tilePx;
    const srcY = this.padPx + (sy / level.tileWorld) * this.tilePx;
    const srcW = (sw / level.tileWorld) * this.tilePx;
    const srcH = (sh / level.tileWorld) * this.tilePx;
    const destX = (tile.left + sx - viewport.cx) * viewport.zoom * this.dpr + this.width * this.dpr / 2;
    const destY = (tile.top + sy - viewport.cy) * viewport.zoom * this.dpr + this.height * this.dpr / 2;
    const destW = sw * viewport.zoom * this.dpr;
    const destH = sh * viewport.zoom * this.dpr;
    ctx.drawImage(tile.canvas, srcX, srcY, srcW, srcH, destX, destY, destW, destH);
  }

  /** Sort fallback levels from coarsest-best to finest-best so higher-res tiles paint on top. */
  sortedFallbackLevelsBackToFront(targetZoom, excludeLevel) {
    const out = [];
    for (const level of this.levels.values()) {
      if (level === excludeLevel || level.tiles.size === 0) continue;
      out.push(level);
    }
    // Paint worse matches first, best match last (on top)
    out.sort((a, b) => {
      const aGe = a.zoom >= targetZoom ? 0 : 1;
      const bGe = b.zoom >= targetZoom ? 0 : 1;
      if (aGe !== bGe) return bGe - aGe;
      return Math.abs(Math.log(b.zoom / targetZoom)) - Math.abs(Math.log(a.zoom / targetZoom));
    });
    return out;
  }

  /** Draw all matching fallback tiles covering `worldRect` back-to-front (never early-stopping on partial hit). */
  drawFallbackTilesForWorldRect(ctx, worldRect, fallbackLevels, viewport, protectedTiles) {
    let blits = 0;
    for (const level of fallbackLevels) {
      const range = tileRangeForWorldRect(worldRect, level.tileWorld);
      for (let ty = range.ty0; ty <= range.ty1; ty++) {
        for (let tx = range.tx0; tx <= range.tx1; tx++) {
          const tile = level.tiles.get(tx + "," + ty);
          if (!tile) continue;
          const tileRect = {
            left: tile.left,
            top: tile.top,
            right: tile.left + level.tileWorld,
            bottom: tile.top + level.tileWorld
          };
          const inter = intersectRect(worldRect, tileRect);
          if (!inter) continue;
          tile.lastUsed = ++this.tick;
          protectedTiles.add(tile);
          this.drawTile(
            ctx, tile, level, viewport,
            inter.left - tile.left,
            inter.top - tile.top,
            inter.right - inter.left,
            inter.bottom - inter.top
          );
          blits += 1;
          this.pyramidFallbacks += 1;
        }
      }
    }
    return blits;
  }

  render(viewport, active, dynamicStrokes, gestureActive) {
    const hasAnyLevelTile = this.levels.size > 0;
    const ov = this.ensureOverview(dynamicStrokes);

    if (gestureActive && !this.gestureWasActive) {
      if (this.deferredTilesRemaining > 0) this.cancelledRestores += 1;
    }

    const levelZoom = this.currentLevel ? this.currentLevel.zoom : null;
    const zoomMatches = levelZoom !== null && Math.abs(levelZoom - viewport.zoom) <= 1e-3;

    let preview = false;
    let strokesDrawn = 0;
    let blits = 0;
    let hitCells = 0;
    let totalCells = 0;
    const protectedTiles = new Set();
    const ctx = this.ctx;

    if (gestureActive && !zoomMatches) {
      // Layer 0: Paper + Full-coverage World Overview (guarantees 0% blank holes!)
      fillPaper(ctx, this.canvas);
      if (ov) {
        this.drawOverview(ctx, viewport);
        blits += 1;
      } else if (dynamicStrokes.length > 0 || this.scene.strokes.length > 0) {
        // Empty-scene or no-overview fallback: draw full screen vectors (never drop content)
        strokesDrawn += drawVisibleScreenRect(ctx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, fullScreenRect(this.width, this.height));
      }

      // Layer 1: Paint all cached pyramid tiles back-to-front on top of overview
      const visWorld = visibleWorldRect(viewport, this.width, this.height);
      const fallbackLevels = this.sortedFallbackLevelsBackToFront(viewport.zoom, null);
      if (fallbackLevels.length > 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "low";
        blits += this.drawFallbackTilesForWorldRect(ctx, visWorld, fallbackLevels, viewport, protectedTiles);
        ctx.restore();
      }

      strokesDrawn += this.drawOutsideOverviewStrokes(ctx, viewport);
      this.previewMode = true;
      this.previewFrames += 1;
      preview = true;
      this.deferredTilesRemaining = 1;
      hitCells = 1;
      totalCells = 1;
    } else {
      // Settled or pure pan at matching zoom: activate target level and progressively rasterize missing tiles
      if (!zoomMatches) this.activateLevel(viewport);
      const level = this.currentLevel;
      const range = this.visibleTileRange(level, viewport);
      const missing = [];
      const centerX = viewport.cx;
      const centerY = viewport.cy;

      for (let ty = range.ty0; ty <= range.ty1; ty++) {
        for (let tx = range.tx0; tx <= range.tx1; tx++) {
          totalCells += 1;
          const tile = level.tiles.get(tx + "," + ty);
          if (tile) {
            tile.lastUsed = ++this.tick;
            protectedTiles.add(tile);
            hitCells += 1;
          } else {
            const tileCx = (tx + 0.5) * level.tileWorld;
            const tileCy = (ty + 0.5) * level.tileWorld;
            const dist2 = (tileCx - centerX) ** 2 + (tileCy - centerY) ** 2;
            missing.push({ tx, ty, dist2 });
          }
        }
      }

      const writing = Boolean(active);
      let budget;
      if (!hasAnyLevelTile) {
        // Cold start: build all visible tiles synchronously so initial paint is crisp HD
        budget = missing.length;
      } else if (writing && this.pauseRestoreWhileWriting) {
        budget = 0;
      } else {
        budget = this.tileBudgetIdle;
      }

      if (missing.length > 0 && budget > 0) {
        missing.sort((a, b) => a.dist2 - b.dist2);
        const toBuild = Math.min(budget, missing.length);
        for (let i = 0; i < toBuild; i++) {
          const m = missing[i];
          const res = this.createTile(level, m.tx, m.ty, dynamicStrokes);
          protectedTiles.add(res.tile);
          strokesDrawn += res.strokesDrawn;
          hitCells += 1;
        }
        missing.splice(0, toBuild);
      }

      this.deferredTilesRemaining = missing.length;
      this.evictIfNeeded(protectedTiles);

      fillPaper(ctx, this.canvas);

      // If any current-level tiles are still pending, Layer 0 (overview) + Layer 1 (pyramid)
      // provide 100% spatial coverage underneath with zero blank holes!
      if (missing.length > 0) {
        if (ov) {
          this.drawOverview(ctx, viewport);
          blits += 1;
        }
        const fallbackLevels = this.sortedFallbackLevelsBackToFront(viewport.zoom, level);
        if (fallbackLevels.length > 0) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "low";
          for (const m of missing) {
            const cellWorld = {
              left: m.tx * level.tileWorld,
              top: m.ty * level.tileWorld,
              right: (m.tx + 1) * level.tileWorld,
              bottom: (m.ty + 1) * level.tileWorld
            };
            blits += this.drawFallbackTilesForWorldRect(ctx, cellWorld, fallbackLevels, viewport, protectedTiles);
          }
          ctx.restore();
        }
        if (!ov) {
          // Scene had 0 initial strokes (so no overview); draw dynamic strokes directly for missing cells
          const full = fullScreenRect(this.width, this.height);
          for (const m of missing) {
            const left = (m.tx * level.tileWorld - viewport.cx) * viewport.zoom + this.width / 2;
            const top = (m.ty * level.tileWorld - viewport.cy) * viewport.zoom + this.height / 2;
            const size = level.tileWorld * viewport.zoom;
            const clipped = intersectRect({ left, top, right: left + size, bottom: top + size }, full);
            if (clipped) {
              strokesDrawn += drawVisibleScreenRect(ctx, this.scene, dynamicStrokes, viewport, this.width, this.height, this.dpr, clipped);
            }
          }
        }
        strokesDrawn += this.drawOutsideOverviewStrokes(ctx, viewport);
      }

      // Layer 2: Crisp current-zoom opaque tiles
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;
      for (let ty = range.ty0; ty <= range.ty1; ty++) {
        for (let tx = range.tx0; tx <= range.tx1; tx++) {
          const tile = level.tiles.get(tx + "," + ty);
          if (!tile) continue;
          tile.lastUsed = ++this.tick;
          this.drawTile(ctx, tile, level, viewport);
          blits += 1;
        }
      }
      ctx.restore();

      this.previewMode = missing.length > 0;
      preview = this.previewMode;
    }

    this.lastVectorStrokesDrawn = strokesDrawn;
    this.lastTileBlits = blits;
    this.lastCacheReuseRatio = totalCells ? hitCells / totalCells : 1;
    this.totalVectorStrokesDrawn += strokesDrawn;
    this.totalTileBlits += blits;
    drawActiveOnTop(ctx, active, viewport, this.width, this.height, this.dpr);
    this.gestureWasActive = gestureActive;
    this.currentViewport = cloneViewport(viewport);
    return preview;
  }

  /** Update overview AND all cached zoom levels immediately so returning to any old zoom never loses strokes. */
  addDynamicStroke(stroke, _viewport) {
    if (!stroke || !stroke.bounds) return;

    if (this.overview) {
      const ov = this.overview;
      if (rectContains(ov.bounds, stroke.bounds)) {
        ov.ctx.save();
        ov.ctx.setTransform(ov.scale, 0, 0, ov.scale, -ov.bounds.left * ov.scale, -ov.bounds.top * ov.scale);
        drawFlatStroke(ov.ctx, stroke);
        ov.ctx.restore();
      } else {
        this.outsideOverviewStrokes.push(stroke);
      }
    }

    for (const level of this.levels.values()) {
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
  }

  finishInteraction(viewport, _dynamicStrokes = []) {
    const startedAt = performance.now();
    const needsRestore = this.previewMode || !this.currentLevel || Math.abs(this.currentLevel.zoom - viewport.zoom) > 1e-3;
    let missingCount = 0;
    if (needsRestore) {
      this.activateLevel(viewport);
      const range = this.visibleTileRange(this.currentLevel, viewport);
      for (let ty = range.ty0; ty <= range.ty1; ty++) {
        for (let tx = range.tx0; tx <= range.tx1; tx++) {
          if (!this.currentLevel.tiles.has(tx + "," + ty)) missingCount += 1;
        }
      }
      this.deferredTilesRemaining = missingCount;
      this.fullRestores += 1;
    }
    this.gestureWasActive = false;
    this.lastRestoreMs = performance.now() - startedAt;
    return { ms: this.lastRestoreMs, rebuilt: needsRestore, deferredTiles: missingCount, strokesDrawn: 0 };
  }

  hasPendingWork() {
    return this.deferredTilesRemaining > 0;
  }

  flushPending(viewport, dynamicStrokes = []) {
    this.ensureOverview(dynamicStrokes);
    if (!this.currentLevel || Math.abs(this.currentLevel.zoom - viewport.zoom) > 1e-3) {
      this.activateLevel(viewport);
    }
    const level = this.currentLevel;
    const range = this.visibleTileRange(level, viewport);
    const protectedTiles = new Set();
    let built = 0;
    for (let ty = range.ty0; ty <= range.ty1; ty++) {
      for (let tx = range.tx0; tx <= range.tx1; tx++) {
        let tile = level.tiles.get(tx + "," + ty);
        if (!tile) {
          const res = this.createTile(level, tx, ty, dynamicStrokes);
          tile = res.tile;
          built += 1;
        }
        protectedTiles.add(tile);
      }
    }
    this.evictIfNeeded(protectedTiles);
    this.deferredTilesRemaining = 0;
    this.previewMode = false;
    this.render(viewport, null, dynamicStrokes, false);
    return built;
  }

  getStats() {
    let tileCount = 0;
    for (const level of this.levels.values()) tileCount += level.tiles.size;
    return {
      strategy: "D",
      cacheBytesEstimate: this.totalBytes,
      overviewBytes: this.overview ? this.overview.bytes : 0,
      overviewBuildMs: this.overviewBuildMs,
      overviewScale: this.overview ? this.overview.scale : null,
      overviewSize: this.overview ? { width: this.overview.pixelW, height: this.overview.pixelH } : null,
      maxBytes: this.maxBytes,
      tileCount,
      levelCount: this.levels.size,
      currentLevelZoom: this.currentLevel ? this.currentLevel.zoom : null,
      tilesCreated: this.tilesCreated,
      evictions: this.evictions,
      previewFrames: this.previewFrames,
      fullRestores: this.fullRestores,
      cancelledRestores: this.cancelledRestores,
      deferredTilesRemaining: this.deferredTilesRemaining,
      pyramidFallbacks: this.pyramidFallbacks,
      overviewBlits: this.overviewBlits,
      lastRestoreMs: this.lastRestoreMs,
      lastVectorStrokesDrawn: this.lastVectorStrokesDrawn,
      lastTileBlits: this.lastTileBlits,
      lastCacheReuseRatio: this.lastCacheReuseRatio,
      totalVectorStrokesDrawn: this.totalVectorStrokesDrawn,
      totalTileBlits: this.totalTileBlits,
      cacheOverCap: this.totalBytes > this.maxBytes
    };
  }

  dispose() {
    if (this.overview) {
      this.overview.canvas.width = 0;
      this.overview.canvas.height = 0;
      this.overview = null;
    }
    this.outsideOverviewStrokes = [];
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
    this.currentLevelKey = null;
    this.deferredTilesRemaining = 0;
  }
}
