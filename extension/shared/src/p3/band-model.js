// SPDX-License-Identifier: Apache-2.0

import { outlineFromSmoothed, streamlinePoints, strokeRadius } from "../core/geometry.js";

export const DEFAULT_BAND_HEIGHT = 1024;

// Runtime-only WeakMap cache for smooth pen outlines so IndexedDB persistence stays compact
const strokeOutlineCache = new WeakMap();

export function computeStrokeBBox(points, pad = 0) {
  if (!points || points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad
  };
}

export function getStrokeBandRange(bbox, bandHeight = DEFAULT_BAND_HEIGHT, maxBands = Infinity) {
  const safeHeight = Math.max(128, Number(bandHeight) || DEFAULT_BAND_HEIGHT);
  const rawStart = Math.floor(bbox.minY / safeHeight);
  const rawEnd = Math.floor(bbox.maxY / safeHeight);
  const startBand = Math.max(0, rawStart);
  const endBand = Math.min(maxBands - 1, Math.max(startBand, rawEnd));
  const indices = [];
  for (let b = startBand; b <= endBand; b++) {
    indices.push(b);
  }
  return { startBand, endBand, indices };
}

export function getBandRect(bandIndex, bandHeight, pageHeight) {
  const top = bandIndex * bandHeight;
  const remaining = Math.max(0, pageHeight - top);
  const height = Math.min(bandHeight, remaining);
  return { index: bandIndex, top, height };
}

export function distancePointToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

export function hitTestStroke(stroke, x, y, eraserRadius = 10) {
  if (!stroke || !stroke.points || stroke.points.length === 0) return false;
  const halfWidth = (stroke.width || 3) * 0.5;
  const hitRadius = eraserRadius + halfWidth;
  const bbox = stroke.bbox || computeStrokeBBox(stroke.points, halfWidth);
  if (
    x < bbox.minX - hitRadius ||
    x > bbox.maxX + hitRadius ||
    y < bbox.minY - hitRadius ||
    y > bbox.maxY + hitRadius
  ) {
    return false;
  }

  const thresholdSq = hitRadius * hitRadius;
  const pts = stroke.points;
  if (pts.length === 1) {
    const dx = x - pts[0].x;
    const dy = y - pts[0].y;
    return dx * dx + dy * dy <= thresholdSq;
  }
  for (let i = 1; i < pts.length; i++) {
    const dSq = distancePointToSegmentSq(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
    if (dSq <= thresholdSq) return true;
  }
  return false;
}

/**
 * Sample along an eraser motion segment to prevent tunneling through thin strokes
 * during fast pointer swipes.
 */
export function hitTestStrokesBySegment(strokes, x1, y1, x2, y2, eraserRadius = 10) {
  const hitIds = [];
  if (!strokes || strokes.length === 0) return hitIds;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  const step = Math.max(4, eraserRadius * 0.5);
  const steps = Math.max(1, Math.ceil(dist / step));

  const segMinX = Math.min(x1, x2) - eraserRadius;
  const segMaxX = Math.max(x1, x2) + eraserRadius;
  const segMinY = Math.min(y1, y2) - eraserRadius;
  const segMaxY = Math.max(y1, y2) + eraserRadius;

  for (let s = 0; s < strokes.length; s++) {
    const stroke = strokes[s];
    const halfWidth = (stroke.width || 3) * 0.5;
    const bbox = stroke.bbox || computeStrokeBBox(stroke.points, halfWidth);
    if (
      bbox.maxX + halfWidth < segMinX ||
      bbox.minX - halfWidth > segMaxX ||
      bbox.maxY + halfWidth < segMinY ||
      bbox.minY - halfWidth > segMaxY
    ) {
      continue;
    }
    let hit = false;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const sx = x1 + dx * t;
      const sy = y1 + dy * t;
      if (hitTestStroke(stroke, sx, sy, eraserRadius)) {
        hit = true;
        break;
      }
    }
    if (hit) hitIds.push(stroke.id);
  }
  return hitIds;
}

function normalizePoints(pts) {
  const out = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    out[i] = {
      x: p.x,
      y: p.y,
      pressure: Number.isFinite(p.pressure) ? p.pressure : 0.5
    };
  }
  return out;
}

export function cacheStrokeOutline(stroke, outline) {
  if (!stroke || !Array.isArray(outline)) return;
  strokeOutlineCache.set(stroke, {
    len: stroke.points ? stroke.points.length : 0,
    width: stroke.width || 3,
    outline
  });
}

export function getStrokeOutline(stroke) {
  if (!stroke || !stroke.points || stroke.points.length < 2) return [];
  const baseWidth = stroke.width || 3;
  const cached = strokeOutlineCache.get(stroke);
  if (cached && cached.len === stroke.points.length && cached.width === baseWidth) {
    return cached.outline;
  }
  const normalized = normalizePoints(stroke.points);
  const smoothed = streamlinePoints(normalized);
  const outline = outlineFromSmoothed(smoothed, baseWidth);
  strokeOutlineCache.set(stroke, {
    len: stroke.points.length,
    width: baseWidth,
    outline
  });
  return outline;
}

/**
 * Trace a closed midpoint quadratic Bezier path around a smooth stroke outline polygon.
 * Filling a single closed Bezier path eliminates segment-joint AA stacking and stair-step kinks.
 */
export function traceOutline(ctx, outline, offsetX = 0, offsetY = 0) {
  const count = outline.length;
  if (count < 3) return false;
  const first = outline[0];
  const second = outline[1];
  const startX = (first.x + second.x) * 0.5 - offsetX;
  const startY = (first.y + second.y) * 0.5 - offsetY;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let i = 1; i < count; i++) {
    const current = outline[i];
    const next = outline[(i + 1) % count];
    ctx.quadraticCurveTo(
      current.x - offsetX,
      current.y - offsetY,
      (current.x + next.x) * 0.5 - offsetX,
      (current.y + next.y) * 0.5 - offsetY
    );
  }
  ctx.quadraticCurveTo(first.x - offsetX, first.y - offsetY, startX, startY);
  ctx.closePath();
  return true;
}

/**
 * Render a single stroke (pen or highlighter) to a Canvas 2D context.
 * - Pen uses P1's streamlinePoints + outlineFromSmoothed + closed quadratic Bezier fill
 *   for smooth, pressure-tapered curves without segment-joint aliasing or stair-stepping.
 * - Highlighter uses a single beginPath() + quadraticCurveTo + stroke() pass so
 *   self-overlapping regions within the same stroke NEVER darken.
 */
export function renderStrokeToContext(ctx, stroke, options = {}) {
  const { offsetX = 0, offsetY = 0, outline: explicitOutline = null } = options;
  const pts = stroke?.points;
  if (!pts || pts.length === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = stroke.alpha ?? 0.34;
    ctx.globalCompositeOperation = stroke.composite || "source-over";
    ctx.strokeStyle = stroke.color || "#fde047";
    ctx.fillStyle = stroke.color || "#fde047";
    ctx.lineWidth = stroke.width || 18;

    const drawPts = pts.length > 2 ? streamlinePoints(normalizePoints(pts), 0.35) : pts;
    ctx.beginPath();
    if (drawPts.length === 1) {
      ctx.arc(drawPts[0].x - offsetX, drawPts[0].y - offsetY, (stroke.width || 18) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(drawPts[0].x - offsetX, drawPts[0].y - offsetY);
      for (let i = 1; i < drawPts.length - 1; i++) {
        const midX = (drawPts[i].x + drawPts[i + 1].x) * 0.5 - offsetX;
        const midY = (drawPts[i].y + drawPts[i + 1].y) * 0.5 - offsetY;
        ctx.quadraticCurveTo(drawPts[i].x - offsetX, drawPts[i].y - offsetY, midX, midY);
      }
      const last = drawPts[drawPts.length - 1];
      ctx.lineTo(last.x - offsetX, last.y - offsetY);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Pen stroke: smooth streamlined pressure outline filled as a single closed quadratic Bezier path
  ctx.globalAlpha = stroke.alpha ?? 1;
  ctx.fillStyle = stroke.color || "#dc2626";
  const baseWidth = stroke.width || 3;
  const outline = explicitOutline || getStrokeOutline(stroke);

  if (outline && outline.length >= 3) {
    traceOutline(ctx, outline, offsetX, offsetY);
    ctx.fill();
  } else {
    const p = pts[0];
    const pressure = Number.isFinite(p.pressure) ? p.pressure : 0.5;
    const r = Math.max(0.75, strokeRadius(pressure, baseWidth));
    ctx.beginPath();
    ctx.arc(p.x - offsetX, p.y - offsetY, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
