// SPDX-License-Identifier: Apache-2.0

import { GEOMETRY } from "../config.js";

const SQRT_HALF = Math.SQRT1_2;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function clampPressure(pressure) {
  if (!Number.isFinite(pressure)) return GEOMETRY.minPressure;
  return clamp(pressure, GEOMETRY.minPressure, 1);
}

export function strokeRadius(pressure, strokeWidth) {
  const normalized = clamp(Number.isFinite(pressure) ? pressure : GEOMETRY.minPressure, GEOMETRY.minPressure, 1);
  return strokeWidth * 0.5 * (GEOMETRY.radiusBase + GEOMETRY.radiusPressureGain * normalized);
}

function sqDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function unitSegmentVector(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.sqrt(dx * dx + dy * dy);
  return length > 0.0001 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 };
}

function normalPoint(point, normal, radius) {
  return { x: point.x + normal.x * radius, y: point.y + normal.y * radius, pressure: 0 };
}

function pushInteriorOutlineLR(point, radius, uPrev, uCurr, left, right) {
  const dot = uPrev.x * uCurr.x + uPrev.y * uCurr.y;
  if (dot < 0) {
    const nPrev = { x: -uPrev.y, y: uPrev.x };
    const nCurr = { x: -uCurr.y, y: uCurr.x };
    left.push(normalPoint(point, nPrev, radius), normalPoint(point, nCurr, radius));
    right.push(normalPoint(point, { x: -nPrev.x, y: -nPrev.y }, radius), normalPoint(point, { x: -nCurr.x, y: -nCurr.y }, radius));
    return;
  }
  const bx = uPrev.x + uCurr.x;
  const by = uPrev.y + uCurr.y;
  const blen = Math.sqrt(bx * bx + by * by);
  const tangent = blen > 0.001 ? { x: bx / blen, y: by / blen } : uCurr;
  const normal = { x: -tangent.y, y: tangent.x };
  left.push(normalPoint(point, normal, radius));
  right.push(normalPoint(point, { x: -normal.x, y: -normal.y }, radius));
}

function pushEndCap(point, radius, uEnd, out) {
  const normal = { x: -uEnd.y, y: uEnd.x };
  out.push(
    { x: point.x + (uEnd.x + normal.x) * SQRT_HALF * radius, y: point.y + (uEnd.y + normal.y) * SQRT_HALF * radius, pressure: 0 },
    { x: point.x + uEnd.x * radius, y: point.y + uEnd.y * radius, pressure: 0 },
    { x: point.x + (uEnd.x - normal.x) * SQRT_HALF * radius, y: point.y + (uEnd.y - normal.y) * SQRT_HALF * radius, pressure: 0 }
  );
}

function pushStartCap(point, radius, uStart, out) {
  const normal = { x: -uStart.y, y: uStart.x };
  out.push(
    { x: point.x + (-uStart.x - normal.x) * SQRT_HALF * radius, y: point.y + (-uStart.y - normal.y) * SQRT_HALF * radius, pressure: 0 },
    { x: point.x - uStart.x * radius, y: point.y - uStart.y * radius, pressure: 0 },
    { x: point.x + (-uStart.x + normal.x) * SQRT_HALF * radius, y: point.y + (-uStart.y + normal.y) * SQRT_HALF * radius, pressure: 0 }
  );
}

function dedupeForOutline(points) {
  const pts = [];
  for (const point of points) {
    const last = pts[pts.length - 1];
    if (last && sqDistance(last, point) < GEOMETRY.minStableSpacingSq) continue;
    pts.push({ x: point.x, y: point.y, pressure: point.pressure });
  }
  const lastRaw = points[points.length - 1];
  const lastDedup = pts[pts.length - 1];
  if (lastRaw && lastDedup && sqDistance(lastRaw, lastDedup) >= GEOMETRY.minTailSq) {
    pts.push({ x: lastRaw.x, y: lastRaw.y, pressure: lastRaw.pressure });
  }
  return pts;
}

/** Offline streamline pass. LiveFreehandStroke produces the same result incrementally. */
export function streamlinePoints(raw, streamline = GEOMETRY.streamline) {
  if (raw.length <= 2) return raw.map((point) => ({ x: point.x, y: point.y, pressure: point.pressure }));
  const pull = clamp(1 - streamline, GEOMETRY.minPull, GEOMETRY.maxPull);
  const filtered = [{ x: raw[0].x, y: raw[0].y, pressure: raw[0].pressure }];
  for (let index = 1; index < raw.length; index++) {
    const current = raw[index];
    const previous = filtered[filtered.length - 1];
    const distanceSq = sqDistance(current, previous);
    if (distanceSq < GEOMETRY.minRawSpacingSq && index + 1 < raw.length) continue;
    filtered.push({
      x: previous.x + (current.x - previous.x) * pull,
      y: previous.y + (current.y - previous.y) * pull,
      pressure: previous.pressure + (current.pressure - previous.pressure) * pull
    });
  }
  const lastRaw = raw[raw.length - 1];
  const lastFiltered = filtered[filtered.length - 1];
  if (lastFiltered) {
    lastFiltered.x = lastRaw.x;
    lastFiltered.y = lastRaw.y;
    lastFiltered.pressure = lastRaw.pressure;
  }
  return filtered;
}

/** Build the closed pressure-varying outline for already-smoothed points. */
export function outlineFromSmoothed(points, strokeWidth) {
  const pts = dedupeForOutline(points);
  const count = pts.length;
  if (count < 2) return [];
  const left = [];
  const right = [];
  let uPrev = unitSegmentVector(pts[0], pts[1]);
  const r0 = strokeRadius(pts[0].pressure, strokeWidth);
  const n0 = { x: -uPrev.y, y: uPrev.x };
  left.push(normalPoint(pts[0], n0, r0));
  right.push(normalPoint(pts[0], { x: -n0.x, y: -n0.y }, r0));
  const uFirst = uPrev;
  for (let index = 1; index < count - 1; index++) {
    const uCurr = unitSegmentVector(pts[index], pts[index + 1]);
    const radius = strokeRadius(pts[index].pressure, strokeWidth);
    pushInteriorOutlineLR(pts[index], radius, uPrev, uCurr, left, right);
    uPrev = uCurr;
  }
  const pEnd = pts[count - 1];
  const rEnd = strokeRadius(pEnd.pressure, strokeWidth);
  const uEnd = uPrev;
  const nEnd = { x: -uEnd.y, y: uEnd.x };
  left.push(normalPoint(pEnd, nEnd, rEnd));
  right.push(normalPoint(pEnd, { x: -nEnd.x, y: -nEnd.y }, rEnd));
  const outline = [];
  outline.push(...left);
  pushEndCap(pEnd, rEnd, uEnd, outline);
  for (let index = right.length - 1; index >= 0; index--) outline.push(right[index]);
  pushStartCap(pts[0], r0, uFirst, outline);
  return outline;
}

/** Causal incremental state. Only the newest raw sample and outline tail change per call. */
export class LiveFreehandStroke {
  constructor() {
    this.strokeWidth = 0;
    this.rawCount = 0;
    this.lastRaw = null;
    this.streamStable = [];
    this.dedupStable = [];
    this.radii = [];
    this.uVecs = [];
    this.leftStable = [];
    this.rightStable = [];
  }

  clear() {
    this.rawCount = 0;
    this.lastRaw = null;
    this.streamStable.length = 0;
    this.dedupStable.length = 0;
    this.radii.length = 0;
    this.uVecs.length = 0;
    this.leftStable.length = 0;
    this.rightStable.length = 0;
  }

  begin(first, strokeWidth) {
    this.clear();
    this.strokeWidth = strokeWidth;
    this.rawCount = 1;
    const point = { x: first.x, y: first.y, pressure: first.pressure };
    this.lastRaw = point;
    this.streamStable.push(point);
    this.dedupStable.push({ ...point });
    this.radii.push(strokeRadius(point.pressure, strokeWidth));
  }

  pushSample(point) {
    if (this.rawCount === 0) {
      this.begin(point, this.strokeWidth);
      return;
    }
    if (this.rawCount === 1) {
      this.lastRaw = { x: point.x, y: point.y, pressure: point.pressure };
      this.rawCount = 2;
      return;
    }
    const previousRaw = this.lastRaw;
    if (previousRaw) {
      const previousStream = this.streamStable[this.streamStable.length - 1];
      if (sqDistance(previousRaw, previousStream) >= GEOMETRY.minRawSpacingSq) {
        const pull = clamp(1 - GEOMETRY.streamline, GEOMETRY.minPull, GEOMETRY.maxPull);
        const stablePoint = {
          x: previousStream.x + (previousRaw.x - previousStream.x) * pull,
          y: previousStream.y + (previousRaw.y - previousStream.y) * pull,
          pressure: previousStream.pressure + (previousRaw.pressure - previousStream.pressure) * pull
        };
        this.streamStable.push(stablePoint);
        this.pushDedupStable(stablePoint);
      }
    }
    this.lastRaw = { x: point.x, y: point.y, pressure: point.pressure };
    this.rawCount += 1;
  }

  pushDedupStable(point) {
    const last = this.dedupStable[this.dedupStable.length - 1];
    if (sqDistance(point, last) < GEOMETRY.minStableSpacingSq) return;
    const previousCount = this.dedupStable.length;
    this.dedupStable.push(point);
    this.radii.push(strokeRadius(point.pressure, this.strokeWidth));
    const uNew = unitSegmentVector(last, point);
    this.uVecs.push(uNew);
    const index = previousCount - 1;
    const anchor = this.dedupStable[index];
    const radius = this.radii[index];
    if (index === 0) {
      const n = { x: -uNew.y, y: uNew.x };
      this.leftStable.push(normalPoint(anchor, n, radius));
      this.rightStable.push(normalPoint(anchor, { x: -n.x, y: -n.y }, radius));
      return;
    }
    const uPrev = this.uVecs[index - 1];
    pushInteriorOutlineLR(anchor, radius, uPrev, uNew, this.leftStable, this.rightStable);
  }

  rebuildOutlineForWidth(strokeWidth) {
    this.strokeWidth = strokeWidth;
    this.dedupStable.length = 0;
    this.radii.length = 0;
    this.uVecs.length = 0;
    this.leftStable.length = 0;
    this.rightStable.length = 0;
    if (this.streamStable.length === 0) return;
    this.dedupStable.push({ ...this.streamStable[0] });
    this.radii.push(strokeRadius(this.streamStable[0].pressure, strokeWidth));
    for (let index = 1; index < this.streamStable.length; index++) this.pushDedupStable(this.streamStable[index]);
  }

  buildSmoothed() {
    if (this.rawCount === 0) return [];
    if (this.rawCount === 1) return this.streamStable.map((point) => ({ ...point }));
    const result = this.streamStable.map((point) => ({ ...point }));
    if (this.lastRaw) result.push({ ...this.lastRaw });
    return result;
  }

  buildOutline(strokeWidth = this.strokeWidth) {
    if (Math.abs(this.strokeWidth - strokeWidth) > GEOMETRY.epsilon) this.rebuildOutlineForWidth(strokeWidth);
    const outline = [];
    if (this.rawCount < 2) return outline;
    const tail = this.lastRaw;
    const m = this.dedupStable.length;
    if (!tail || m === 0) return outline;
    const lastDedup = this.dedupStable[m - 1];
    const hasTail = sqDistance(tail, lastDedup) >= GEOMETRY.minTailSq;
    const count = m + (hasTail ? 1 : 0);
    if (count < 2) return outline;

    const leftTail = [];
    const rightTail = [];
    let tailLength = 0;
    let pEnd;
    let rEnd;
    let uEnd;
    let uStart;

    if (!hasTail) {
      if (m < 2) return outline;
      pEnd = lastDedup;
      rEnd = this.radii[m - 1];
      uEnd = this.uVecs[m - 2];
      const normal = { x: -uEnd.y, y: uEnd.x };
      leftTail.push(normalPoint(pEnd, normal, rEnd));
      rightTail.push(normalPoint(pEnd, { x: -normal.x, y: -normal.y }, rEnd));
      tailLength = 1;
      uStart = this.uVecs[0];
    } else {
      const uTail = unitSegmentVector(lastDedup, tail);
      const rTail = strokeRadius(tail.pressure, this.strokeWidth);
      const pPrev = lastDedup;
      const rPrev = this.radii[m - 1];
      if (m === 1) {
        const normal = { x: -uTail.y, y: uTail.x };
        leftTail.push(normalPoint(pPrev, normal, rPrev));
        rightTail.push(normalPoint(pPrev, { x: -normal.x, y: -normal.y }, rPrev));
        tailLength = 1;
      } else {
        const uPrev = this.uVecs[m - 2];
        const dot = uPrev.x * uTail.x + uPrev.y * uTail.y;
        if (dot < 0) {
          const nPrev = { x: -uPrev.y, y: uPrev.x };
          const nCurr = { x: -uTail.y, y: uTail.x };
          leftTail.push(normalPoint(pPrev, nPrev, rPrev), normalPoint(pPrev, nCurr, rPrev));
          rightTail.push(normalPoint(pPrev, { x: -nPrev.x, y: -nPrev.y }, rPrev), normalPoint(pPrev, { x: -nCurr.x, y: -nCurr.y }, rPrev));
          tailLength = 2;
        } else {
          const bx = uPrev.x + uTail.x;
          const by = uPrev.y + uTail.y;
          const blen = Math.sqrt(bx * bx + by * by);
          const tangent = blen > 0.001 ? { x: bx / blen, y: by / blen } : uTail;
          const normal = { x: -tangent.y, y: tangent.x };
          leftTail.push(normalPoint(pPrev, normal, rPrev));
          rightTail.push(normalPoint(pPrev, { x: -normal.x, y: -normal.y }, rPrev));
          tailLength = 1;
        }
      }
      const nEnd = { x: -uTail.y, y: uTail.x };
      leftTail.push(normalPoint(tail, nEnd, rTail));
      rightTail.push(normalPoint(tail, { x: -nEnd.x, y: -nEnd.y }, rTail));
      tailLength += 1;
      pEnd = tail;
      rEnd = rTail;
      uEnd = uTail;
      uStart = m === 1 ? uTail : this.uVecs[0];
    }

    outline.push(...this.leftStable, ...leftTail.slice(0, tailLength));
    pushEndCap(pEnd, rEnd, uEnd, outline);
    for (let index = tailLength - 1; index >= 0; index--) outline.push(rightTail[index]);
    for (let index = this.rightStable.length - 1; index >= 0; index--) outline.push(this.rightStable[index]);
    pushStartCap(this.dedupStable[0], this.radii[0], uStart, outline);
    return outline;
  }
}
