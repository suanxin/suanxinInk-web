// SPDX-License-Identifier: Apache-2.0

/**
 * G01 Hold-to-Shape Recognizer (Section 4.3) & Temporary Ink Manager (Section 4.4, R15).
 * Recognizes Rectangle, Diamond, Ellipse, Single-Stroke Arrow, and Straight Line
 * when holding still ~300ms after drawing >= 10 points.
 */

import {
  createDiamondPrimitive,
  createEllipsePrimitive,
  createLinePrimitive,
  createRectPrimitive,
  pointToSegmentDistSq
} from "./shapes.js";

function snapAngle(sx, sy, ex, ey) {
  const dx = ex - sx;
  const dy = ey - sy;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return { x2: ex, y2: ey };
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;

  // Snap within 6.5° of horizontal / vertical
  for (const target of [0, 90, -90, 180, -180]) {
    if (Math.abs(deg - target) <= 6.5) {
      const rad = (target * Math.PI) / 180;
      return { x2: sx + Math.cos(rad) * len, y2: sy + Math.sin(rad) * len };
    }
  }
  // Snap within 5° of 45° diagonals
  for (const target of [45, 135, -45, -135]) {
    if (Math.abs(deg - target) <= 5.0) {
      const rad = (target * Math.PI) / 180;
      return { x2: sx + Math.cos(rad) * len, y2: sy + Math.sin(rad) * len };
    }
  }
  return { x2: ex, y2: ey };
}

function polylineLength(pts, from = 0, to = pts.length - 1) {
  let sum = 0;
  for (let i = from + 1; i <= to; i++) {
    sum += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return sum;
}

function shoelaceArea(pts) {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Attempt to recognize a pen stroke's points into a real editable shape (Section 4.3).
 * Returns a shape object (rect/diamond/ellipse/arrow/line) or null.
 */
export function recognizeInkShape(points, opts = {}) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const color = opts.color || "#0f172a";
  const strokeWidth = opts.strokeWidth || 2.6;
  const fillHatch = Boolean(opts.fillHatch);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (Math.max(w, h) < 28 && diag < 30) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const closeDist = Math.hypot(last.x - first.x, last.y - first.y);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = Math.max(1, w * 0.5);
  const ry = Math.max(1, h * 0.5);
  const m = Math.min(w, h);

  // Closed shape branch: Rectangle, Diamond, Ellipse
  if (points.length >= 6 && w >= 24 && h >= 24 && closeDist <= 0.45 * (w + h)) {
    const area = shoelaceArea(points);
    const q = area / Math.max(1, w * h);

    // 1. Rectangle
    if (q >= 0.82) {
      const corners = [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY]
      ];
      let cornersHit = 0;
      const cornerR = 0.35 * m;
      for (const [kx, ky] of corners) {
        if (points.some((p) => Math.hypot(p.x - kx, p.y - ky) <= cornerR)) cornersHit++;
      }
      let edgeDistSum = 0;
      for (const p of points) {
        const d = Math.min(
          Math.abs(p.x - minX),
          Math.abs(p.x - maxX),
          Math.abs(p.y - minY),
          Math.abs(p.y - maxY)
        );
        edgeDistSum += d;
      }
      if (cornersHit >= 3 && edgeDistSum / points.length < 0.22 * m) {
        return createRectPrimitive(minX, minY, w, h, color, strokeWidth, fillHatch);
      }
    }

    // 2. Diamond
    if (q <= 0.68) {
      const mids = [
        [cx, minY],
        [maxX, cy],
        [cx, maxY],
        [minX, cy]
      ];
      const corners = [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY]
      ];
      let midsHit = 0;
      for (const [mx, my] of mids) {
        if (points.some((p) => Math.hypot(p.x - mx, p.y - my) <= 0.35 * m)) midsHit++;
      }
      let cornersHit = 0;
      for (const [kx, ky] of corners) {
        if (points.some((p) => Math.hypot(p.x - kx, p.y - ky) <= 0.22 * m)) cornersHit++;
      }
      let manhattanSum = 0;
      for (const p of points) {
        manhattanSum += Math.abs(p.x - cx) / rx + Math.abs(p.y - cy) / ry;
      }
      const meanM = manhattanSum / points.length;
      if (midsHit >= 3 && cornersHit <= 1 && Math.abs(meanM - 1) < 0.24) {
        return createDiamondPrimitive(minX, minY, w, h, color, strokeWidth, fillHatch);
      }
    }

    // 3. Ellipse (snaps to circle if aspect 0.80–1.25)
    if (q >= 0.62 && q <= 0.88) {
      const radii = points.map((p) => Math.hypot((p.x - cx) / rx, (p.y - cy) / ry));
      const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
      const variance = radii.reduce((a, r) => a + (r - meanR) ** 2, 0) / radii.length;
      const stdR = Math.sqrt(variance);
      if (Math.abs(meanR - 1) < 0.20 && stdR < 0.16) {
        const aspect = w / h;
        if (aspect >= 0.80 && aspect <= 1.25) {
          const avgR = (rx + ry) * 0.5;
          return createEllipsePrimitive(cx - avgR, cy - avgR, avgR * 2, avgR * 2, color, strokeWidth, fillHatch);
        }
        return createEllipsePrimitive(minX, minY, w, h, color, strokeWidth, fillHatch);
      }
    }
  }

  // Open shape branch: 4. Single-Stroke Arrow, 5. Straight Line
  const totalArc = polylineLength(points);
  if (totalArc < 30) return null;

  // 4. Single-stroke arrow: look for tip in 50%–97% cumulative arc length
  let cum = 0;
  let tipIdx = -1;
  let maxDistFromStart = -1;
  if (points.length >= 5) {
    for (let i = 1; i < points.length; i++) {
      cum += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      const frac = cum / totalArc;
      if (frac >= 0.50 && frac <= 0.97) {
      const d = Math.hypot(points[i].x - first.x, points[i].y - first.y);
        if (d > maxDistFromStart) {
          maxDistFromStart = d;
          tipIdx = i;
        }
      }
    }
  }

  if (tipIdx > 1 && tipIdx < points.length - 1) {
    const tip = points[tipIdx];
    const shaftChord = Math.hypot(tip.x - first.x, tip.y - first.y);
    const shaftArc = polylineLength(points, 0, tipIdx);
    const wingLen = Math.hypot(last.x - tip.x, last.y - tip.y);
    const lastDistFromStart = Math.hypot(last.x - first.x, last.y - first.y);

    if (
      shaftChord >= 30 &&
      wingLen >= 6 &&
      wingLen <= 80 &&
      wingLen <= shaftChord * 0.52 &&
      shaftChord / Math.max(1, shaftArc) >= 0.88 &&
      lastDistFromStart <= maxDistFromStart + 1
    ) {
      const ux = (tip.x - first.x) / shaftChord;
      const uy = (tip.y - first.y) / shaftChord;
      const wx = (last.x - tip.x) / wingLen;
      const wy = (last.y - tip.y) / wingLen;
      const cosAng = ux * wx + uy * wy;

      let maxDev = 0;
      for (let i = 1; i < tipIdx; i++) {
        const d = Math.sqrt(pointToSegmentDistSq(points[i].x, points[i].y, first.x, first.y, tip.x, tip.y).distSq);
        if (d > maxDev) maxDev = d;
      }

      if (cosAng <= 0.25 && maxDev <= Math.max(0.14 * shaftChord, 10)) {
        const snapped = snapAngle(first.x, first.y, tip.x, tip.y);
        return createLinePrimitive("arrow", first.x, first.y, snapped.x2, snapped.y2, color, strokeWidth);
      }
    }
  }

  // 5. Straight line
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  if (chord >= 30 && chord / totalArc >= 0.91) {
    let maxDev = 0;
    let sumDev = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const d = Math.sqrt(pointToSegmentDistSq(points[i].x, points[i].y, first.x, first.y, last.x, last.y).distSq);
      if (d > maxDev) maxDev = d;
      sumDev += d;
    }
    const meanDev = sumDev / Math.max(1, points.length - 2);
    if (maxDev <= Math.max(0.10 * chord, 8) && meanDev <= Math.max(0.05 * chord, 4.5)) {
      const snapped = snapAngle(first.x, first.y, last.x, last.y);
      return createLinePrimitive("line", first.x, first.y, snapped.x2, snapped.y2, color, strokeWidth);
    }
  }

  return null;
}

/**
 * Temporary Ink Manager (Section 4.4 & R15).
 * Holds strokes/shapes for holdMs (default 1800ms), then fades over fadeMs (400ms).
 * Never saved, never exported, never enters Undo history.
 */
export class TempInkManager {
  constructor(holdMs = 1800, fadeMs = 400) {
    this.holdMs = Math.max(500, Math.min(8000, holdMs));
    this.fadeMs = fadeMs;
    this.items = []; // { kind: "stroke"|"shape", data, createdAt }
  }

  add(kind, data, now = performance.now()) {
    // Refresh existing items' lifetime so continuous temporary marks fade together
    for (const item of this.items) {
      item.createdAt = now;
    }
    this.items.push({ kind, data, createdAt: now });
  }

  clear() {
    this.items = [];
  }

  hasActive(now = performance.now()) {
    this.prune(now);
    return this.items.length > 0;
  }

  prune(now = performance.now()) {
    const ttl = this.holdMs + this.fadeMs;
    this.items = this.items.filter((it) => now - it.createdAt < ttl);
  }

  getRenderList(now = performance.now()) {
    this.prune(now);
    return this.items.map((it) => {
      const age = now - it.createdAt;
      const alpha = age <= this.holdMs ? 1 : Math.max(0, 1 - (age - this.holdMs) / this.fadeMs);
      return { kind: it.kind, data: it.data, alpha };
    });
  }
}
