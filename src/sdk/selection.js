// SPDX-License-Identifier: Apache-2.0

/**
 * Unified Cross-Collection Selection, Marquee, 8-Handle Transform & Lock Engine.
 * Works across strokes[], shapes[], and images[] with single-commit Undo support (R09, R10, R14).
 */

import {
  applyBoxTransformToShape,
  getLineMidpoint,
  getShapeBounds,
  hitTestSingleShape,
  moveShapeBy,
  pointToSegmentDistSq
} from "./shapes.js";
import { isConnectableShape, unbindMissingTargets, updateConnectedLines } from "./connectors.js";

export function getStrokeBounds(stroke) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of stroke.points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const pad = Math.max(2, (stroke.width || 4) * 0.75);
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(2, maxX - minX + pad * 2),
    height: Math.max(2, maxY - minY + pad * 2)
  };
}

export function hitTestSingleStroke(stroke, wx, wy, tolerance = 10) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return false;
  const tol = (stroke.width || 4) * 0.75 + tolerance;
  const tolSq = tol * tol;
  const pts = stroke.points;
  if (pts.length === 1) {
    const dx = wx - pts[0].x;
    const dy = wy - pts[0].y;
    return dx * dx + dy * dy <= tolSq;
  }
  for (let i = 1; i < pts.length; i++) {
    if (pointToSegmentDistSq(wx, wy, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y).distSq <= tolSq) {
      return true;
    }
  }
  return false;
}

export function getItemBounds(ref, page) {
  if (ref.kind === "stroke") {
    const st = page.strokes.find((s) => s.id === ref.id);
    return st ? getStrokeBounds(st) : null;
  }
  if (ref.kind === "shape") {
    const sh = page.shapes.find((s) => s.id === ref.id);
    return sh ? getShapeBounds(sh) : null;
  }
  if (ref.kind === "image") {
    const img = page.images.find((i) => i.id === ref.id);
    return img ? { x: img.x, y: img.y, width: img.width, height: img.height } : null;
  }
  return null;
}

export function getItemObject(ref, page) {
  if (ref.kind === "stroke") return page.strokes.find((s) => s.id === ref.id) || null;
  if (ref.kind === "shape") return page.shapes.find((s) => s.id === ref.id) || null;
  if (ref.kind === "image") return page.images.find((i) => i.id === ref.id) || null;
  return null;
}

/**
 * Tiered unified point hit-test:
 * 1) Unlocked strokes (topmost visual layer)
 * 2) Unlocked non-line shapes
 * 3) Unlocked images
 * 4) Unlocked lines/arrows
 * 5) Locked items (ONLY if allowLocked = true, e.g. single click on empty area to unlock)
 */
export function hitTestUnified(page, wx, wy, tolerance = 10, allowLocked = true) {
  const { strokes = [], shapes = [], images = [] } = page;

  // 1. Unlocked strokes
  for (let i = strokes.length - 1; i >= 0; i--) {
    const st = strokes[i];
    if (st.locked) continue;
    if (hitTestSingleStroke(st, wx, wy, tolerance)) return { kind: "stroke", id: st.id, item: st };
  }
  // 2. Unlocked non-line shapes
  for (let i = shapes.length - 1; i >= 0; i--) {
    const sh = shapes[i];
    if (sh.locked || sh.type === "line" || sh.type === "arrow") continue;
    if (hitTestSingleShape(sh, wx, wy, tolerance)) return { kind: "shape", id: sh.id, item: sh };
  }
  // 3. Unlocked images
  for (let i = images.length - 1; i >= 0; i--) {
    const img = images[i];
    if (img.locked) continue;
    if (wx >= img.x && wx <= img.x + img.width && wy >= img.y && wy <= img.y + img.height) {
      return { kind: "image", id: img.id, item: img };
    }
  }
  // 4. Unlocked lines/arrows
  for (let i = shapes.length - 1; i >= 0; i--) {
    const sh = shapes[i];
    if (sh.locked || (sh.type !== "line" && sh.type !== "arrow")) continue;
    if (hitTestSingleShape(sh, wx, wy, tolerance)) return { kind: "shape", id: sh.id, item: sh };
  }

  if (!allowLocked) return null;

  // 5. Fallback: locked items so user can single-click to unlock without interfering with foreground
  for (let i = shapes.length - 1; i >= 0; i--) {
    const sh = shapes[i];
    if (!sh.locked) continue;
    if (hitTestSingleShape(sh, wx, wy, tolerance)) return { kind: "shape", id: sh.id, item: sh };
  }
  for (let i = images.length - 1; i >= 0; i--) {
    const img = images[i];
    if (!img.locked) continue;
    if (wx >= img.x && wx <= img.x + img.width && wy >= img.y && wy <= img.y + img.height) {
      return { kind: "image", id: img.id, item: img };
    }
  }
  for (let i = strokes.length - 1; i >= 0; i--) {
    const st = strokes[i];
    if (!st.locked) continue;
    if (hitTestSingleStroke(st, wx, wy, tolerance)) return { kind: "stroke", id: st.id, item: st };
  }
  return null;
}

function rectsIntersect(a, b) {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

/**
 * Marquee box selection (excludes locked items so locked background never hijacks marquee!).
 */
export function selectByMarquee(page, rect) {
  const out = [];
  for (const st of page.strokes || []) {
    if (st.locked) continue;
    if (rectsIntersect(rect, getStrokeBounds(st))) out.push({ kind: "stroke", id: st.id });
  }
  for (const sh of page.shapes || []) {
    if (sh.locked) continue;
    if (rectsIntersect(rect, getShapeBounds(sh))) out.push({ kind: "shape", id: sh.id });
  }
  for (const img of page.images || []) {
    if (img.locked) continue;
    if (rectsIntersect(rect, { x: img.x, y: img.y, width: img.width, height: img.height })) {
      out.push({ kind: "image", id: img.id });
    }
  }
  return out;
}

export function computeSelectionBounds(selection, page) {
  if (!selection || selection.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ref of selection) {
    const b = getItemBounds(ref, page);
    if (!b) continue;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/**
 * 8 resize handles around expanded selection box (+6px screen space).
 */
export function getSelectionHandles(box, padWorld = 6) {
  const x0 = box.x - padWorld;
  const y0 = box.y - padWorld;
  const x1 = box.x + box.width + padWorld;
  const y1 = box.y + box.height + padWorld;
  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  return [
    { name: "nw", x: x0, y: y0 },
    { name: "n", x: mx, y: y0 },
    { name: "ne", x: x1, y: y0 },
    { name: "e", x: x1, y: my },
    { name: "se", x: x1, y: y1 },
    { name: "s", x: mx, y: y1 },
    { name: "sw", x: x0, y: y1 },
    { name: "w", x: x0, y: my }
  ];
}

/**
 * 4 connector handles at +18px outside a single connectable shape or image (Section 2.2).
 */
export function getConnectorHandles(box, offsetWorld = 18) {
  const mx = box.x + box.width * 0.5;
  const my = box.y + box.height * 0.5;
  return [
    { name: "conn-n", x: mx, y: box.y - offsetWorld },
    { name: "conn-e", x: box.x + box.width + offsetWorld, y: my },
    { name: "conn-s", x: mx, y: box.y + box.height + offsetWorld },
    { name: "conn-w", x: box.x - offsetWorld, y: my }
  ];
}

export function hitTestSelectionControl(selection, page, wx, wy, zoom = 1) {
  if (!selection || selection.length === 0) return null;
  const hitR = 11 / Math.max(0.25, zoom);

  // Single non-elbow line/arrow gets 3 dedicated handles: start, end, mid
  if (selection.length === 1 && selection[0].kind === "shape") {
    const sh = getItemObject(selection[0], page);
    if (sh && !sh.locked && (sh.type === "line" || sh.type === "arrow") && !sh.isElbow) {
      const mid = getLineMidpoint(sh);
      if (Math.hypot(wx - sh.x, wy - sh.y) <= hitR) return { type: "line-start", shape: sh };
      if (Math.hypot(wx - sh.x2, wy - sh.y2) <= hitR) return { type: "line-end", shape: sh };
      if (Math.hypot(wx - mid.x, wy - mid.y) <= hitR) return { type: "line-mid", shape: sh };
      return null;
    }
  }

  const box = computeSelectionBounds(selection, page);
  if (!box) return null;

  // Check if all selected items are locked (no resize handles when locked)
  const anyUnlocked = selection.some((ref) => {
    const obj = getItemObject(ref, page);
    return obj && !obj.locked;
  });
  if (!anyUnlocked) return null;

  const padW = 6 / Math.max(0.25, zoom);
  for (const h of getSelectionHandles(box, padW)) {
    if (Math.hypot(wx - h.x, wy - h.y) <= hitR) {
      return { type: "resize", handle: h.name, box };
    }
  }

  // Single connectable target also exposes 4 connector handles at +18px
  if (selection.length === 1) {
    const obj = getItemObject(selection[0], page);
    const connectable = selection[0].kind === "image" || (selection[0].kind === "shape" && isConnectableShape(obj));
    if (connectable) {
      const connR = 12 / Math.max(0.25, zoom);
      const offsetW = 18 / Math.max(0.25, zoom);
      for (const ch of getConnectorHandles(box, offsetW)) {
        if (Math.hypot(wx - ch.x, wy - ch.y) <= connR) {
          return { type: "connector", handle: ch.name, sourceId: obj.id, x: ch.x, y: ch.y };
        }
      }
    }
  }
  return null;
}

/**
 * Snapshot selected objects before move/resize so each pointermove computes cleanly from origin.
 */
export function captureSelectionSnapshot(selection, page) {
  const oldBox = computeSelectionBounds(selection, page);
  const origins = new Map();
  const selectedIds = new Set(selection.map((r) => r.id));
  for (const ref of selection) {
    const obj = getItemObject(ref, page);
    if (!obj || obj.locked) continue;
    origins.set(`${ref.kind}:${ref.id}`, structuredClone(obj));
  }
  return { oldBox, origins, selectedIds };
}

export function applySelectionMove(selection, page, snapshot, dx, dy) {
  for (const ref of selection) {
    const key = `${ref.kind}:${ref.id}`;
    const origin = snapshot.origins.get(key);
    const obj = getItemObject(ref, page);
    if (!origin || !obj || obj.locked) continue;

    if (ref.kind === "stroke") {
      for (let i = 0; i < obj.points.length; i++) {
        obj.points[i].x = origin.points[i].x + dx;
        obj.points[i].y = origin.points[i].y + dy;
      }
    } else if (ref.kind === "image") {
      obj.x = origin.x + dx;
      obj.y = origin.y + dy;
    } else if (ref.kind === "shape") {
      if (obj.type === "line" || obj.type === "arrow") {
        // Bound endpoints will be recomputed by updateConnectedLines; only shift free endpoints + control
        if (!origin.startBoundId) {
          obj.x = origin.x + dx;
          obj.y = origin.y + dy;
        }
        if (!origin.endBoundId) {
          obj.x2 = origin.x2 + dx;
          obj.y2 = origin.y2 + dy;
        }
        if (origin.control) {
          const bothBoundAndMoving =
            (!origin.startBoundId || snapshot.selectedIds.has(origin.startBoundId)) &&
            (!origin.endBoundId || snapshot.selectedIds.has(origin.endBoundId));
          if (bothBoundAndMoving) {
            obj.control = { x: origin.control.x + dx, y: origin.control.y + dy };
          }
        }
      } else {
        moveShapeBy(obj, origin, dx, dy);
      }
    }
  }
  updateConnectedLines(page.shapes, page.images);
}

export function applySelectionResize(selection, page, snapshot, handle, dx, dy, keepAspect = false) {
  const ob = snapshot.oldBox;
  if (!ob) return;
  let nx = ob.x;
  let ny = ob.y;
  let nw = ob.width;
  let nh = ob.height;
  const minSize = 10;

  if (handle.includes("e")) nw = Math.max(minSize, ob.width + dx);
  if (handle.includes("w")) {
    nw = Math.max(minSize, ob.width - dx);
    nx = ob.x + (ob.width - nw);
  }
  if (handle.includes("s")) nh = Math.max(minSize, ob.height + dy);
  if (handle.includes("n")) {
    nh = Math.max(minSize, ob.height - dy);
    ny = ob.y + (ob.height - nh);
  }

  // Keep aspect ratio on Shift (or default for single image corner drag)
  const singleImage = selection.length === 1 && selection[0].kind === "image" && handle.length === 2;
  if ((keepAspect || singleImage) && ob.width > 1 && ob.height > 1) {
    const ratio = ob.width / ob.height;
    if (handle.length === 2) {
      const sx = nw / ob.width;
      const sy = nh / ob.height;
      if (Math.abs(sx - 1) >= Math.abs(sy - 1)) {
        nh = Math.max(minSize, nw / ratio);
        if (handle.includes("n")) ny = ob.y + (ob.height - nh);
      } else {
        nw = Math.max(minSize, nh * ratio);
        if (handle.includes("w")) nx = ob.x + (ob.width - nw);
      }
    } else if (handle === "e" || handle === "w") {
      const cy = ob.y + ob.height * 0.5;
      nh = Math.max(minSize, nw / ratio);
      ny = cy - nh * 0.5;
    } else if (handle === "n" || handle === "s") {
      const cx = ob.x + ob.width * 0.5;
      nw = Math.max(minSize, nh * ratio);
      nx = cx - nw * 0.5;
    }
  }

  const newBox = { x: nx, y: ny, width: nw, height: nh };
  const safeW = Math.max(1, ob.width);
  const safeH = Math.max(1, ob.height);
  const sx = newBox.width / safeW;
  const sy = newBox.height / safeH;

  for (const ref of selection) {
    const origin = snapshot.origins.get(`${ref.kind}:${ref.id}`);
    const obj = getItemObject(ref, page);
    if (!origin || !obj || obj.locked) continue;

    if (ref.kind === "stroke") {
      for (let i = 0; i < obj.points.length; i++) {
        obj.points[i].x = newBox.x + (origin.points[i].x - ob.x) * sx;
        obj.points[i].y = newBox.y + (origin.points[i].y - ob.y) * sy;
      }
    } else if (ref.kind === "image") {
      obj.x = newBox.x + (origin.x - ob.x) * sx;
      obj.y = newBox.y + (origin.y - ob.y) * sy;
      obj.width = Math.max(20, origin.width * sx);
      obj.height = Math.max(20, origin.height * sy);
    } else if (ref.kind === "shape") {
      applyBoxTransformToShape(obj, origin, ob, newBox);
    }
  }
  updateConnectedLines(page.shapes, page.images);
}

/**
 * Toggle lock on selection (if any selected item is locked -> unlock all selected; else lock all).
 */
export function toggleLockSelection(selection, page) {
  if (!selection || selection.length === 0) return false;
  const objs = selection.map((r) => getItemObject(r, page)).filter(Boolean);
  if (objs.length === 0) return false;
  const anyLocked = objs.some((o) => Boolean(o.locked));
  const nextLocked = !anyLocked;
  for (const o of objs) {
    o.locked = nextLocked;
  }
  // If locking images, move locked images to bottom of images array (置底锁定)
  if (nextLocked && Array.isArray(page.images)) {
    const lockedImgs = page.images.filter((i) => i.locked);
    const unlockedImgs = page.images.filter((i) => !i.locked);
    page.images.splice(0, page.images.length, ...lockedImgs, ...unlockedImgs);
  }
  return true;
}

function replaceInPlace(arr, next) {
  if (Array.isArray(arr)) {
    arr.splice(0, arr.length, ...next);
    return arr;
  }
  return next;
}

/**
 * Delete only unlocked items from selection; unbind dangling connectors.
 */
export function deleteUnlockedSelection(selection, page) {
  if (!selection || selection.length === 0) return 0;
  const delStrokeIds = new Set();
  const delShapeIds = new Set();
  const delImageIds = new Set();

  for (const ref of selection) {
    const obj = getItemObject(ref, page);
    if (!obj || obj.locked) continue;
    if (ref.kind === "stroke") delStrokeIds.add(ref.id);
    else if (ref.kind === "shape") delShapeIds.add(ref.id);
    else if (ref.kind === "image") delImageIds.add(ref.id);
  }

  const total = delStrokeIds.size + delShapeIds.size + delImageIds.size;
  if (total === 0) return 0;

  if (delStrokeIds.size > 0) page.strokes = replaceInPlace(page.strokes, page.strokes.filter((s) => !delStrokeIds.has(s.id)));
  if (delShapeIds.size > 0) page.shapes = replaceInPlace(page.shapes, page.shapes.filter((s) => !delShapeIds.has(s.id)));
  if (delImageIds.size > 0) page.images = replaceInPlace(page.images, page.images.filter((i) => !delImageIds.has(i.id)));

  unbindMissingTargets(page.shapes, page.images);
  return total;
}

/**
 * Clear all unlocked items on current page while preserving locked items (R10).
 */
export function clearUnlockedPage(page) {
  const before = (page.strokes?.length || 0) + (page.shapes?.length || 0) + (page.images?.length || 0);
  page.strokes = replaceInPlace(page.strokes, (page.strokes || []).filter((s) => Boolean(s.locked)));
  page.shapes = replaceInPlace(page.shapes, (page.shapes || []).filter((s) => Boolean(s.locked)));
  page.images = replaceInPlace(page.images, (page.images || []).filter((i) => Boolean(i.locked)));
  const after = page.strokes.length + page.shapes.length + page.images.length;
  unbindMissingTargets(page.shapes, page.images);
  return before - after;
}
