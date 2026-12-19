// SPDX-License-Identifier: Apache-2.0

/**
 * Dynamic Connector & Topology Engine (G05, Section 6.3, Section 2.4, R09).
 * Handles snap-target lookup, boundary anchor updates on target move/resize,
 * graceful unbinding on deletion, and topology-preserving cloning.
 */

import { computeAnchorPoint, getShapeBounds, hashSeed } from "./shapes.js";

export const CONNECTABLE_SHAPE_TYPES = new Set([
  "rect",
  "diamond",
  "ellipse",
  "graph-node",
  "step-badge",
  "text",
  "array",
  "matrix",
  "web-card"
]);

export function isConnectableShape(shape) {
  return Boolean(shape && CONNECTABLE_SHAPE_TYPES.has(shape.type));
}

function getTargetCenter(target) {
  const isImage = target.blobId !== undefined && !target.type;
  const b = isImage
    ? { x: target.x, y: target.y, width: target.width, height: target.height }
    : getShapeBounds(target);
  return { x: b.x + b.width * 0.5, y: b.y + b.height * 0.5, bounds: b };
}

/**
 * Find the topmost connectable target (shape or image) near (px, py).
 * Reference tolerances: new arrow = 25, endpoint drag = 22, handle/node drag = 28.
 */
export function findSnapTarget(shapes, images, px, py, opts = {}) {
  const excludeId = opts.excludeId || null;
  const tolerance = opts.tolerance ?? 25;
  const maxAnchorDist = tolerance * 2.2;

  // Check shapes top-to-bottom first, then images top-to-bottom
  const candidates = [];
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.id === excludeId) continue;
    if (!isConnectableShape(s)) continue;
    candidates.push(s);
  }
  for (let i = images.length - 1; i >= 0; i--) {
    const img = images[i];
    if (img.id === excludeId) continue;
    candidates.push(img);
  }

  for (const target of candidates) {
    const { bounds } = getTargetCenter(target);
    if (
      px < bounds.x - tolerance ||
      px > bounds.x + bounds.width + tolerance ||
      py < bounds.y - tolerance ||
      py > bounds.y + bounds.height + tolerance
    ) {
      continue;
    }
    const towardX = opts.otherX !== undefined ? opts.otherX : px;
    const towardY = opts.otherY !== undefined ? opts.otherY : py;
    const anchor = computeAnchorPoint(target, towardX, towardY);
    if (!anchor) continue;
    // Accept if pointer is inside target OR close enough to computed anchor
    const inside =
      px >= bounds.x &&
      px <= bounds.x + bounds.width &&
      py >= bounds.y &&
      py <= bounds.y + bounds.height;
    if (inside || Math.hypot(px - anchor.x, py - anchor.y) <= maxAnchorDist) {
      return { target, anchor };
    }
  }
  return null;
}

/**
 * Recompute all bound line/arrow endpoints from current target positions.
 * Per Section 6.3: compute start using old end, then compute end using new start.
 */
export function updateConnectedLines(shapes, images) {
  const targetMap = new Map();
  for (const s of shapes) {
    if (isConnectableShape(s)) targetMap.set(s.id, s);
  }
  for (const img of images) {
    targetMap.set(img.id, img);
  }

  let changed = false;
  for (const line of shapes) {
    if (line.type !== "line" && line.type !== "arrow") continue;
    const startTarget = line.startBoundId ? targetMap.get(line.startBoundId) : null;
    const endTarget = line.endBoundId ? targetMap.get(line.endBoundId) : null;
    if (!startTarget && !endTarget) continue;

    let sx = line.x;
    let sy = line.y;
    let ex = line.x2;
    let ey = line.y2;

    if (startTarget) {
      const toward = endTarget ? getTargetCenter(endTarget) : { x: ex, y: ey };
      const a = computeAnchorPoint(startTarget, toward.x, toward.y);
      if (a && Number.isFinite(a.x) && Number.isFinite(a.y)) {
        sx = a.x;
        sy = a.y;
      }
    }
    if (endTarget) {
      const toward = startTarget ? getTargetCenter(startTarget) : { x: sx, y: sy };
      const a = computeAnchorPoint(endTarget, toward.x, toward.y);
      if (a && Number.isFinite(a.x) && Number.isFinite(a.y)) {
        ex = a.x;
        ey = a.y;
      }
    }

    if (
      Math.abs(sx - line.x) > 0.01 ||
      Math.abs(sy - line.y) > 0.01 ||
      Math.abs(ex - line.x2) > 0.01 ||
      Math.abs(ey - line.y2) > 0.01
    ) {
      line.x = sx;
      line.y = sy;
      line.x2 = ex;
      line.y2 = ey;
      changed = true;
    }
  }
  return changed;
}

/**
 * When targets are deleted, keep lines' last visible endpoints and clear dangling bound IDs.
 */
export function unbindMissingTargets(shapes, images) {
  const validIds = new Set();
  for (const s of shapes) {
    if (isConnectableShape(s)) validIds.add(s.id);
  }
  for (const img of images) validIds.add(img.id);

  for (const line of shapes) {
    if (line.type !== "line" && line.type !== "arrow") continue;
    if (line.startBoundId && !validIds.has(line.startBoundId)) {
      line.startBoundId = null;
    }
    if (line.endBoundId && !validIds.has(line.endBoundId)) {
      line.endBoundId = null;
    }
  }
}

/**
 * Clone selected strokes, shapes, and images with (+20, +20) offset and topology remapping (R09).
 * - Both endpoints in selection => cloned line binds to cloned targets.
 * - Only one endpoint in selection => bound end points to clone, other end becomes free.
 * - Only line in selection => both ends become free, geometry preserved.
 */
export function cloneItemsWithTopology({ strokes = [], shapes = [], images = [] }, offsetX = 20, offsetY = 20) {
  const idMap = new Map();
  const makeFreshId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const clonedStrokes = strokes.map((st) => {
    const copy = structuredClone(st);
    copy.id = makeFreshId("st");
    copy.locked = false;
    copy.points = copy.points.map((pt) => ({ ...pt, x: pt.x + offsetX, y: pt.y + offsetY }));
    return copy;
  });

  const clonedImages = images.map((img) => {
    const copy = structuredClone(img);
    const newId = makeFreshId("img");
    idMap.set(img.id, newId);
    copy.id = newId;
    copy.locked = false;
    copy.x += offsetX;
    copy.y += offsetY;
    return copy;
  });

  // First pass: assign new IDs to all selected shapes
  const clonedShapes = shapes.map((sh) => {
    const copy = structuredClone(sh);
    const newId = makeFreshId(sh.type === "graph-node" ? "node" : "sh");
    idMap.set(sh.id, newId);
    copy.id = newId;
    copy.locked = false;
    copy.seed = hashSeed(newId);
    if (copy.type === "line" || copy.type === "arrow") {
      copy.x += offsetX;
      copy.y += offsetY;
      copy.x2 += offsetX;
      copy.y2 += offsetY;
      if (copy.control) {
        copy.control = { x: copy.control.x + offsetX, y: copy.control.y + offsetY };
      }
    } else {
      copy.x += offsetX;
      copy.y += offsetY;
    }
    return copy;
  });

  // Second pass: remap line bindings strictly using idMap
  for (const sh of clonedShapes) {
    if (sh.type !== "line" && sh.type !== "arrow") continue;
    sh.startBoundId = sh.startBoundId && idMap.has(sh.startBoundId) ? idMap.get(sh.startBoundId) : null;
    sh.endBoundId = sh.endBoundId && idMap.has(sh.endBoundId) ? idMap.get(sh.endBoundId) : null;
  }

  return { strokes: clonedStrokes, shapes: clonedShapes, images: clonedImages, idMap };
}
