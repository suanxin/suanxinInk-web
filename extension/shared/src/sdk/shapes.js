// SPDX-License-Identifier: Apache-2.0

/**
 * Suanxin Ink Web — Unified Teaching Geometry, Algorithm Primitives,
 * Rough-Style & Hatch Renderer, Exact Hit-Testing, Anchor Math & Legacy Migration.
 * Covers G02–G08, G10–G12 with zero external dependencies.
 */

export const PAPER_TEMPLATES = Object.freeze({
  dot: { id: "dot", label: "点阵纸", bg: "#f7f4ec", line: "rgba(100, 116, 139, 0.20)", dark: false },
  grid: { id: "grid", label: "方格纸", bg: "#ffffff", line: "rgba(148, 163, 184, 0.28)", dark: false },
  ruled: { id: "ruled", label: "横线纸", bg: "#fdfbf7", line: "rgba(96, 165, 250, 0.28)", dark: false },
  blank: { id: "blank", label: "纯白纸", bg: "#ffffff", line: "transparent", dark: false },
  chalkboard: { id: "chalkboard", label: "黑板", bg: "#183329", line: "rgba(255, 255, 255, 0.08)", dark: true }
});

export const TEXT_PRESETS = Object.freeze([
  { id: "sans", label: "雅黑 20", fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif', fontSize: 20 },
  { id: "mono", label: "代码 22", fontFamily: 'Consolas, "Fira Code", ui-monospace, monospace', fontSize: 22 },
  { id: "kai", label: "楷体 26", fontFamily: 'KaiTi, STKaiti, "Kaiti SC", serif', fontSize: 26 }
]);

export const ARRAY_DEFAULT_CELL_W = 52;
export const ARRAY_DEFAULT_CELL_H = 44;
export const MATRIX_DEFAULT_CELL_W = 56;
export const MATRIX_DEFAULT_CELL_H = 38;
export const MATRIX_ROW_HEADER_W = 36;
export const WEB_CARD_HEADER_H = 44;

export function hashSeed(input) {
  let h = 2166136261;
  const s = String(input || "shape");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const mixed = ((h ^ 0x9e3779b9) & 0x7fffffff) || 1;
  return mixed;
}

/**
 * Park-Miller LCG matching desktop rough.rs for deterministic jitter across redraws/bands.
 */
export function createSeededRng(seed) {
  let state = (Number(seed) & 0x7fffffff) || 1;
  return function next() {
    state = (Math.imul(state, 48271) & 0x7fffffff) || 1;
    return state / 2147483648;
  };
}

export function getShapeSeed(shape) {
  if (Number.isFinite(shape?.seed) && shape.seed > 0) return shape.seed;
  return hashSeed(shape?.id || "shape");
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function parseColorWithAlpha(color, alphaFactor) {
  const c = String(color || "#0f172a").trim();
  let r = 15, g = 23, b = 42, a = 1;
  if (c.startsWith("#")) {
    const hex = c.slice(1);
    if (hex.length === 3) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length >= 6) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
      if (hex.length === 8) a = parseInt(hex.slice(6, 8), 16) / 255;
    }
  } else {
    const m = c.match(/rgba?\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (m) {
      r = Number(m[1]);
      g = Number(m[2]);
      b = Number(m[3]);
      a = m[4] !== undefined ? Number(m[4]) : 1;
    }
  }
  const nextAlpha = clamp(a * alphaFactor, 0.18, 0.50);
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${nextAlpha.toFixed(3)})`;
}

function isLightColor(color) {
  const c = String(color || "#0f172a").trim();
  let r = 15, g = 23, b = 42;
  if (c.startsWith("#") && c.length >= 7) {
    r = parseInt(c.slice(1, 3), 16);
    g = parseInt(c.slice(3, 5), 16);
    b = parseInt(c.slice(5, 7), 16);
  }
  return (0.299 * r + 0.587 * g + 0.114 * b) > 165;
}

// ---------- Line / Curve / Elbow Math (G05) ----------

export function evalQuadBezier(p0, c, p1, t) {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x,
    y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y
  };
}

export function getElbowPoints(shape) {
  const sx = shape.x;
  const sy = shape.y;
  const ex = shape.x2;
  const ey = shape.y2;
  const midX = (sx + ex) * 0.5;
  const raw = [
    { x: sx, y: sy },
    { x: midX, y: sy },
    { x: midX, y: ey },
    { x: ex, y: ey }
  ];
  const dedup = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.hypot(raw[i].x - prev.x, raw[i].y - prev.y) > 0.5) {
      dedup.push(raw[i]);
    }
  }
  return dedup.length >= 2 ? dedup : [{ x: sx, y: sy }, { x: ex, y: ey }];
}

export function getLineMidpoint(shape) {
  if (shape.isElbow) {
    const midX = (shape.x + shape.x2) * 0.5;
    return { x: midX, y: (shape.y + shape.y2) * 0.5 };
  }
  if (shape.control) {
    return evalQuadBezier(
      { x: shape.x, y: shape.y },
      shape.control,
      { x: shape.x2, y: shape.y2 },
      0.5
    );
  }
  return {
    x: (shape.x + shape.x2) * 0.5,
    y: (shape.y + shape.y2) * 0.5
  };
}

/**
 * Inverse quadratic Bezier: solve control point C so curve passes through M at parameter t.
 */
export function solveControlFromDrag(p0, p1, m, t = 0.5) {
  const ct = clamp(t, 0.15, 0.85);
  const u = 1 - ct;
  const denom = 2 * ct * u;
  return {
    x: (m.x - u * u * p0.x - ct * ct * p1.x) / denom,
    y: (m.y - u * u * p0.y - ct * ct * p1.y) / denom
  };
}

export function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const ex = px - ax;
    const ey = py - ay;
    return { distSq: ex * ex + ey * ey, t: 0 };
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return { distSq: ex * ex + ey * ey, t };
}

export function closestTOnLine(shape, px, py, samples = 16) {
  const p0 = { x: shape.x, y: shape.y };
  const p1 = { x: shape.x2, y: shape.y2 };
  if (!shape.control) {
    return clamp(pointToSegmentDistSq(px, py, p0.x, p0.y, p1.x, p1.y).t, 0.15, 0.85);
  }
  let bestT = 0.5;
  let bestD = Infinity;
  let prev = p0;
  for (let i = 1; i <= samples; i++) {
    const t0 = (i - 1) / samples;
    const t1 = i / samples;
    const cur = evalQuadBezier(p0, shape.control, p1, t1);
    const hit = pointToSegmentDistSq(px, py, prev.x, prev.y, cur.x, cur.y);
    if (hit.distSq < bestD) {
      bestD = hit.distSq;
      bestT = t0 + hit.t * (t1 - t0);
    }
    prev = cur;
  }
  return clamp(bestT, 0.15, 0.85);
}

// ---------- Legacy Migration (Section 10.3 & R16) ----------

export function migrateLegacyShape(shape) {
  if (!shape || typeof shape !== "object") return shape;
  if (shape.layoutVersion >= 2) return shape;

  const s = { ...shape };
  if (!Number.isFinite(s.seed)) s.seed = hashSeed(s.id);

  if (s.type === "array") {
    // Legacy P7 array stored x,y,width,height including top 22px index area
    const values = Array.isArray(s.values) ? [...s.values] : [];
    const n = Math.max(1, values.length || s.cellCount || 6);
    if (!Number.isFinite(s.cellWidth)) {
      s.y = (s.y || 0) + 22;
      s.cellWidth = Math.max(24, (s.width || n * ARRAY_DEFAULT_CELL_W) / n);
      s.cellHeight = Math.max(24, (s.height || ARRAY_DEFAULT_CELL_H + 22) - 22);
      s.isVertical = Boolean(s.isVertical);
      s.isOneIndexed = Boolean(s.isOneIndexed);
    }
    s.values = values.length > 0 ? values : Array.from({ length: n }, () => "");
    s.width = s.isVertical ? s.cellWidth : s.cellWidth * s.values.length;
    s.height = s.isVertical ? s.cellHeight * s.values.length : s.cellHeight;
    s.layoutVersion = 2;
    return s;
  }

  if (s.type === "matrix") {
    const rows = clamp(Math.round(s.rows || 4), 1, 40);
    const cols = clamp(Math.round(s.cols || 5), 1, 40);
    s.rows = rows;
    s.cols = cols;
    if (!Number.isFinite(s.cellWidth)) {
      // Legacy P7 matrix used 24px header in rendering
      const legacyHeader = 24;
      s.rowHeaderWidth = legacyHeader;
      s.cellWidth = Math.max(24, ((s.width || cols * MATRIX_DEFAULT_CELL_W + legacyHeader) - legacyHeader) / cols);
      s.cellHeight = Math.max(20, ((s.height || rows * MATRIX_DEFAULT_CELL_H + legacyHeader) - legacyHeader) / rows);
      s.isOneIndexed = Boolean(s.isOneIndexed);
    } else if (!Number.isFinite(s.rowHeaderWidth)) {
      s.rowHeaderWidth = MATRIX_ROW_HEADER_W;
    }
    const existing = Array.isArray(s.cells) ? s.cells : [];
    s.cells = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => String(existing[r]?.[c] ?? ""))
    );
    s.width = s.rowHeaderWidth + cols * s.cellWidth;
    s.height = (rows + 1) * s.cellHeight;
    s.layoutVersion = 2;
    return s;
  }

  if (s.type === "graph-node") {
    if (!Number.isFinite(s.radius)) {
      const w = s.width || 44;
      const h = s.height || 44;
      s.radius = Math.max(12, Math.min(w, h) * 0.5);
      s.width = s.radius * 2;
      s.height = s.radius * 2;
    }
    s.label = String(s.label ?? "1");
    s.layoutVersion = 2;
    return s;
  }

  if (s.type === "step-badge") {
    if (!Number.isFinite(s.radius)) {
      s.radius = Math.max(10, Math.min(s.width || 34, s.height || 34) * 0.5);
    }
    s.width = s.radius * 2;
    s.height = s.radius * 2;
    s.number = Number.isFinite(s.number) ? Math.max(0, Math.floor(s.number)) : 1;
    s.layoutVersion = 2;
    return s;
  }

  if (s.type === "text") {
    s.fontFamily = s.fontFamily || TEXT_PRESETS[0].fontFamily;
    s.fontSize = clamp(Number(s.fontSize) || 20, 12, 160);
    s.text = String(s.text ?? "");
    s.layoutVersion = 2;
    return s;
  }

  s.layoutVersion = 2;
  return s;
}

export function migrateLegacyShapes(shapes) {
  if (!Array.isArray(shapes)) return [];
  return shapes.map((s) => migrateLegacyShape(s));
}

// ---------- Bounds (Geometric vs Visual) ----------

export function getArrayIndexBandSize(shape) {
  const cellH = shape.cellHeight || ARRAY_DEFAULT_CELL_H;
  const fontSize = Math.max(11, Math.round(cellH * 0.42));
  return shape.isVertical ? Math.max(fontSize + 10, 28) : Math.max(fontSize + 8, 24);
}

/**
 * Geometric bounding box (used for selection handles, transforms, and anchor math).
 * NOTE: Does NOT pad zero-length lines to 12 so creation threshold checks work cleanly!
 */
export function getShapeBounds(shape) {
  if (!shape) return { x: 0, y: 0, width: 0, height: 0 };
  if (shape.type === "line" || shape.type === "arrow") {
    let minX = Math.min(shape.x, shape.x2);
    let maxX = Math.max(shape.x, shape.x2);
    let minY = Math.min(shape.y, shape.y2);
    let maxY = Math.max(shape.y, shape.y2);
    if (shape.control && !shape.isElbow) {
      // Exact quadratic Bezier extrema per axis
      const denomX = shape.x - 2 * shape.control.x + shape.x2;
      if (Math.abs(denomX) > 1e-6) {
        const tx = (shape.x - shape.control.x) / denomX;
        if (tx > 0 && tx < 1) {
          const px = evalQuadBezier({ x: shape.x, y: shape.y }, shape.control, { x: shape.x2, y: shape.y2 }, tx).x;
          minX = Math.min(minX, px);
          maxX = Math.max(maxX, px);
        }
      }
      const denomY = shape.y - 2 * shape.control.y + shape.y2;
      if (Math.abs(denomY) > 1e-6) {
        const ty = (shape.y - shape.control.y) / denomY;
        if (ty > 0 && ty < 1) {
          const py = evalQuadBezier({ x: shape.x, y: shape.y }, shape.control, { x: shape.x2, y: shape.y2 }, ty).y;
          minY = Math.min(minY, py);
          maxY = Math.max(maxY, py);
        }
      }
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }
  if (shape.type === "array") {
    const n = Math.max(1, shape.values?.length || 1);
    const cw = shape.cellWidth || ARRAY_DEFAULT_CELL_W;
    const ch = shape.cellHeight || ARRAY_DEFAULT_CELL_H;
    return {
      x: shape.x,
      y: shape.y,
      width: shape.isVertical ? cw : cw * n,
      height: shape.isVertical ? ch * n : ch
    };
  }
  if (shape.type === "matrix") {
    const rows = Math.max(1, shape.rows || 4);
    const cols = Math.max(1, shape.cols || 5);
    const rhW = shape.rowHeaderWidth ?? MATRIX_ROW_HEADER_W;
    const cw = shape.cellWidth || MATRIX_DEFAULT_CELL_W;
    const ch = shape.cellHeight || MATRIX_DEFAULT_CELL_H;
    return {
      x: shape.x,
      y: shape.y,
      width: rhW + cols * cw,
      height: (rows + 1) * ch
    };
  }
  if (shape.type === "graph-node" || shape.type === "step-badge") {
    const d = (shape.radius || (shape.type === "step-badge" ? 17 : 22)) * 2;
    return { x: shape.x, y: shape.y, width: d, height: d };
  }
  return {
    x: shape.x,
    y: shape.y,
    width: Math.max(0, shape.width || 0),
    height: Math.max(0, shape.height || 0)
  };
}

/**
 * Visual bounding box (includes external array indices, arrowheads, line labels, stroke jitter).
 * Used for PNG export bounds, band-layer projection, and viewport culling.
 */
export function getShapeVisualBounds(shape) {
  const b = getShapeBounds(shape);
  const pad = Math.max(6, (shape.strokeWidth || 2.6) * 1.5);
  if (shape.type === "array") {
    const band = getArrayIndexBandSize(shape);
    if (shape.isVertical) {
      return {
        x: b.x - band - 4 - pad,
        y: b.y - pad,
        width: b.width + band + 4 + pad * 2,
        height: b.height + pad * 2
      };
    }
    return {
      x: b.x - pad,
      y: b.y - band - 4 - pad,
      width: b.width + pad * 2,
      height: b.height + band + 4 + pad * 2
    };
  }
  if (shape.type === "line" || shape.type === "arrow") {
    const extra = Math.max(pad, shape.type === "arrow" ? (shape.headSize || 18) : 8);
    let minX = b.x - extra;
    let minY = b.y - extra;
    let maxX = b.x + b.width + extra;
    let maxY = b.y + b.height + extra;
    if (shape.boundText?.text) {
      const mid = getLineMidpoint(shape);
      const fs = shape.boundText.fontSize || 18;
      const tw = Math.max(24, shape.boundText.text.length * fs * 0.72) + 18;
      const th = fs * 1.35 + 10;
      minX = Math.min(minX, mid.x - tw * 0.5);
      maxX = Math.max(maxX, mid.x + tw * 0.5);
      minY = Math.min(minY, mid.y - th * 0.5);
      maxY = Math.max(maxY, mid.y + th * 0.5);
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }
  return { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 };
}

// ---------- Factories (G02–G12) ----------

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createRectPrimitive(x, y, width, height, color = "#0f172a", strokeWidth = 2.6, fillHatch = false) {
  const id = makeId("rect");
  return {
    id,
    type: "rect",
    x,
    y,
    width,
    height,
    color,
    strokeWidth,
    rough: true,
    fillHatch: Boolean(fillHatch),
    boundText: null,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createDiamondPrimitive(x, y, width, height, color = "#0f172a", strokeWidth = 2.6, fillHatch = false) {
  const id = makeId("dia");
  return {
    id,
    type: "diamond",
    x,
    y,
    width,
    height,
    color,
    strokeWidth,
    rough: true,
    fillHatch: Boolean(fillHatch),
    boundText: null,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createEllipsePrimitive(x, y, width, height, color = "#0f172a", strokeWidth = 2.6, fillHatch = false) {
  const id = makeId("ell");
  return {
    id,
    type: "ellipse",
    x,
    y,
    width,
    height,
    color,
    strokeWidth,
    rough: true,
    fillHatch: Boolean(fillHatch),
    boundText: null,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createLinePrimitive(type, x, y, x2, y2, color = "#0f172a", strokeWidth = 2.6) {
  const id = makeId(type === "arrow" ? "arrw" : "line");
  return {
    id,
    type: type === "arrow" ? "arrow" : "line",
    x,
    y,
    x2,
    y2,
    control: null,
    isElbow: false,
    headSize: Math.max(16, strokeWidth * 3.8),
    startBoundId: null,
    endBoundId: null,
    boundText: null,
    color,
    strokeWidth,
    rough: true,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

/**
 * G06 ArrayStrip: drag-to-create formula (Section 8.1 & R06).
 */
export function createArrayFromDrag(x0, y0, x1, y1, color = "#1e293b", strokeWidth = 1.5, isOneIndexed = false) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const isVertical = Math.abs(dy) > Math.abs(dx);
  const axisDist = isVertical ? Math.abs(dy) : Math.abs(dx);
  const cellSpan = isVertical ? ARRAY_DEFAULT_CELL_H : ARRAY_DEFAULT_CELL_W;
  const cellCount = clamp(Math.round(axisDist / cellSpan), 1, 25);
  const totalSpan = cellCount * cellSpan;

  const startX = !isVertical && dx < 0 ? x0 - totalSpan : x0;
  const startY = isVertical && dy < 0 ? y0 - totalSpan : y0;
  const width = isVertical ? ARRAY_DEFAULT_CELL_W : totalSpan;
  const height = isVertical ? totalSpan : ARRAY_DEFAULT_CELL_H;

  const id = makeId("arr");
  return {
    id,
    type: "array",
    x: Math.round(startX),
    y: Math.round(startY),
    width,
    height,
    cellWidth: ARRAY_DEFAULT_CELL_W,
    cellHeight: ARRAY_DEFAULT_CELL_H,
    isVertical,
    isOneIndexed: Boolean(isOneIndexed),
    values: Array.from({ length: cellCount }, () => ""),
    color,
    strokeWidth,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createArrayPrimitive(cx, cy, values = ["", "", "", "", "", ""], color = "#1e293b") {
  const arr = Array.isArray(values) && values.length > 0 ? [...values] : ["", "", "", "", "", ""];
  const width = arr.length * ARRAY_DEFAULT_CELL_W;
  const height = ARRAY_DEFAULT_CELL_H;
  const id = makeId("arr");
  return {
    id,
    type: "array",
    x: Math.round(cx - width * 0.5),
    y: Math.round(cy - height * 0.5),
    width,
    height,
    cellWidth: ARRAY_DEFAULT_CELL_W,
    cellHeight: ARRAY_DEFAULT_CELL_H,
    isVertical: false,
    isOneIndexed: false,
    values: arr,
    color,
    strokeWidth: 1.5,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

/**
 * G08 Matrix/Table: drag-to-create formula (Section 8.2 & R07).
 */
export function createMatrixFromDrag(x0, y0, x1, y1, color = "#1e293b", strokeWidth = 1.5, isOneIndexed = false) {
  const dxRaw = x1 - x0;
  const dyRaw = y1 - y0;
  const dx = Math.abs(dxRaw);
  const dy = Math.abs(dyRaw);

  let rows, cols;
  if (dx < 15 && dy < 15) {
    rows = 4;
    cols = 5;
  } else {
    cols = clamp(Math.round(Math.max(0, dx - MATRIX_ROW_HEADER_W) / MATRIX_DEFAULT_CELL_W), 1, 30);
    rows = clamp(Math.round(Math.max(0, dy - MATRIX_DEFAULT_CELL_H) / MATRIX_DEFAULT_CELL_H), 1, 30);
  }

  const width = MATRIX_ROW_HEADER_W + cols * MATRIX_DEFAULT_CELL_W;
  const height = (rows + 1) * MATRIX_DEFAULT_CELL_H;
  const startX = dxRaw < 0 && !(dx < 15 && dy < 15) ? x0 - width : x0;
  const startY = dyRaw < 0 && !(dx < 15 && dy < 15) ? y0 - height : y0;

  const id = makeId("mat");
  return {
    id,
    type: "matrix",
    x: Math.round(startX),
    y: Math.round(startY),
    width,
    height,
    rows,
    cols,
    rowHeaderWidth: MATRIX_ROW_HEADER_W,
    cellWidth: MATRIX_DEFAULT_CELL_W,
    cellHeight: MATRIX_DEFAULT_CELL_H,
    isOneIndexed: Boolean(isOneIndexed),
    cells: Array.from({ length: rows }, () => Array.from({ length: cols }, () => "")),
    color,
    strokeWidth,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createMatrixPrimitive(cx, cy, rows = 4, cols = 5, color = "#1e293b") {
  const r = clamp(Math.round(rows), 1, 40);
  const c = clamp(Math.round(cols), 1, 40);
  const width = MATRIX_ROW_HEADER_W + c * MATRIX_DEFAULT_CELL_W;
  const height = (r + 1) * MATRIX_DEFAULT_CELL_H;
  const id = makeId("mat");
  return {
    id,
    type: "matrix",
    x: Math.round(cx - width * 0.5),
    y: Math.round(cy - height * 0.5),
    width,
    height,
    rows: r,
    cols: c,
    rowHeaderWidth: MATRIX_ROW_HEADER_W,
    cellWidth: MATRIX_DEFAULT_CELL_W,
    cellHeight: MATRIX_DEFAULT_CELL_H,
    isOneIndexed: false,
    cells: Array.from({ length: r }, () => Array.from({ length: c }, () => "")),
    color,
    strokeWidth: 1.5,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createGraphNodePrimitive(cx, cy, label = "1", color = "#2563eb", strokeWidth = 2.5) {
  const radius = 22;
  const id = makeId("node");
  return {
    id,
    type: "graph-node",
    x: Math.round(cx - radius),
    y: Math.round(cy - radius),
    width: radius * 2,
    height: radius * 2,
    radius,
    color,
    strokeWidth,
    label: String(label),
    rough: true,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createStepBadgePrimitive(cx, cy, number = 1, color = "#dc2626") {
  const radius = 17;
  const id = makeId("badge");
  return {
    id,
    type: "step-badge",
    x: Math.round(cx - radius),
    y: Math.round(cy - radius),
    width: radius * 2,
    height: radius * 2,
    radius,
    number: Math.max(0, Math.floor(Number(number) || 0)),
    color,
    strokeWidth: 2,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function measureTextDimensions(text, fontSize = 20, fontFamily = TEXT_PRESETS[0].fontFamily, ctx = null) {
  const lines = String(text ?? "").split("\n");
  const lineHeight = fontSize * 1.35;
  let maxW = fontSize * 0.6;
  if (ctx && typeof ctx.measureText === "function") {
    ctx.save();
    ctx.font = `600 ${fontSize}px ${fontFamily}`;
    for (const line of lines) {
      const w = ctx.measureText(line || " ").width;
      if (w > maxW) maxW = w;
    }
    ctx.restore();
  } else {
    for (const line of lines) {
      let w = 0;
      for (const ch of line) {
        w += ch.charCodeAt(0) > 255 ? fontSize : fontSize * 0.62;
      }
      if (w > maxW) maxW = w;
    }
  }
  return {
    width: Math.max(Math.ceil(fontSize * 0.6) + 12, Math.ceil(maxW) + 12),
    height: Math.max(Math.ceil(fontSize * 1.2) + 8, Math.ceil(lines.length * lineHeight) + 8)
  };
}

export function createTextPrimitive(x, y, text = "文字标注", color = "#0f172a", fontSize = 20, fontFamily = TEXT_PRESETS[0].fontFamily, ctx = null) {
  const dims = measureTextDimensions(text, fontSize, fontFamily, ctx);
  const id = makeId("txt");
  return {
    id,
    type: "text",
    x: Math.round(x),
    y: Math.round(y),
    width: dims.width,
    height: dims.height,
    text: String(text),
    fontSize: clamp(Number(fontSize) || 20, 12, 160),
    fontFamily,
    color,
    strokeWidth: 2,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

export function createWebCardPrimitive(x, y, url = "", title = "互动课件", width = 880, height = 580) {
  const id = makeId("wcard");
  return {
    id,
    type: "web-card",
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(280, Math.round(width)),
    height: Math.max(200, Math.round(height)),
    headerHeight: WEB_CARD_HEADER_H,
    url: String(url || ""),
    title: String(title || "互动课件"),
    snapshotBlobId: null,
    snapshotWidth: 0,
    snapshotHeight: 0,
    scrollX: 0,
    scrollY: 0,
    annotationsByUrl: {},
    color: "#334155",
    strokeWidth: 2,
    seed: hashSeed(id),
    locked: false,
    layoutVersion: 2
  };
}

// ---------- Anchor Point Math (Section 6.3 & R04) ----------

export function computeAnchorPoint(target, towardX, towardY) {
  if (!target) return null;
  const isImage = target.blobId !== undefined && !target.type;
  const b = isImage
    ? { x: target.x, y: target.y, width: target.width, height: target.height }
    : getShapeBounds(target);

  const cx = b.x + b.width * 0.5;
  const cy = b.y + b.height * 0.5;
  const dx = towardX - cx;
  const dy = towardY - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return { x: cx, y: cy };

  const rx = Math.max(1, b.width * 0.5);
  const ry = Math.max(1, b.height * 0.5);

  if (target.type === "graph-node" || target.type === "step-badge") {
    const r = target.radius || Math.min(rx, ry);
    const t = r / dist;
    return { x: cx + dx * t, y: cy + dy * t };
  }

  if (target.type === "ellipse") {
    const denom = Math.hypot(dx / rx, dy / ry);
    if (denom < 1e-6) return { x: cx, y: cy };
    const t = 1 / denom;
    return { x: cx + dx * t, y: cy + dy * t };
  }

  if (target.type === "diamond") {
    const denom = Math.abs(dx) / rx + Math.abs(dy) / ry;
    if (denom < 1e-6) return { x: cx, y: cy };
    const t = 1 / denom;
    return { x: cx + dx * t, y: cy + dy * t };
  }

  // rect, image, text, array (body), matrix (with headers), web-card
  const denom = Math.max(Math.abs(dx) / rx, Math.abs(dy) / ry);
  if (denom < 1e-6) return { x: cx, y: cy };
  const t = 1 / denom;
  return { x: cx + dx * t, y: cy + dy * t };
}

// ---------- Rough & Hatch Drawing Helpers (Section 3.2) ----------

function drawRoughSegment(ctx, x1, y1, x2, y2, rng) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  if (dist < 0.5) return;
  const maxJ = Math.min(2.0, dist * 0.1);
  for (let pass = 0; pass < 2; pass++) {
    const j = pass === 0 ? maxJ : maxJ * 0.5;
    const mx = (x1 + x2) * 0.5 + (rng() - 0.5) * j * 1.8;
    const my = (y1 + y2) * 0.5 + (rng() - 0.5) * j * 1.8;
    ctx.beginPath();
    ctx.moveTo(x1 + (rng() - 0.5) * j, y1 + (rng() - 0.5) * j);
    ctx.quadraticCurveTo(mx, my, x2 + (rng() - 0.5) * j, y2 + (rng() - 0.5) * j);
    ctx.stroke();
  }
}

function traceRoundedRectPath(ctx, x, y, w, h, r) {
  const cr = clamp(r, 0, Math.min(w, h) * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.lineTo(x + w - cr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
  ctx.lineTo(x + w, y + h - cr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
  ctx.lineTo(x + cr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
  ctx.lineTo(x, y + cr);
  ctx.quadraticCurveTo(x, y, x + cr, y);
  ctx.closePath();
}

function traceDiamondPath(ctx, x, y, w, h) {
  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  ctx.beginPath();
  ctx.moveTo(cx, y);
  ctx.lineTo(x + w, cy);
  ctx.lineTo(cx, y + h);
  ctx.lineTo(x, cy);
  ctx.closePath();
}

function drawHatchFill(ctx, bounds, color, clipPathFn) {
  ctx.save();
  clipPathFn();
  if (typeof ctx.clip === "function") ctx.clip();
  ctx.strokeStyle = parseColorWithAlpha(color, 0.40);
  ctx.lineWidth = 1.4;
  ctx.lineCap = "round";

  // Global-phase 45° hatch spacing = 12 (consistent across Band Layer tiles!)
  const spacing = 12;
  const minSum = bounds.x + bounds.y;
  const maxSum = bounds.x + bounds.width + bounds.y + bounds.height;
  const startS = Math.floor(minSum / spacing) * spacing;

  ctx.beginPath();
  for (let s = startS; s <= maxSum + spacing; s += spacing) {
    // Line x + y = s across [bounds.x, bounds.x + bounds.width]
    const xA = bounds.x;
    const yA = s - xA;
    const xB = bounds.x + bounds.width;
    const yB = s - xB;
    ctx.moveTo(xA, yA);
    ctx.lineTo(xB, yB);
  }
  ctx.stroke();
  ctx.restore();
}

function drawBoundTextCentered(ctx, cx, cy, boundText, fallbackColor = "#0f172a") {
  if (!boundText || !boundText.text) return;
  const fs = clamp(Number(boundText.fontSize) || 20, 10, 140);
  const ff = boundText.fontFamily || TEXT_PRESETS[0].fontFamily;
  const lines = String(boundText.text).split("\n");
  const lh = fs * 1.3;
  const totalH = lines.length * lh;

  ctx.save();
  ctx.fillStyle = boundText.color || fallbackColor;
  ctx.font = `600 ${fs}px ${ff}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], cx, cy - totalH * 0.5 + lh * (i + 0.5));
  }
  ctx.restore();
}

function drawLineLabelPill(ctx, cx, cy, boundText, lineColor) {
  if (!boundText || !boundText.text) return;
  const fs = clamp(Number(boundText.fontSize) || 18, 10, 100);
  const ff = boundText.fontFamily || TEXT_PRESETS[0].fontFamily;
  const lines = String(boundText.text).split("\n");
  const lh = fs * 1.25;

  ctx.save();
  ctx.font = `600 ${fs}px ${ff}`;
  let maxW = 12;
  for (const line of lines) {
    const w = typeof ctx.measureText === "function" ? ctx.measureText(line || " ").width : line.length * fs * 0.65;
    if (w > maxW) maxW = w;
  }
  const padX = 8;
  const padY = 4;
  const pw = maxW + padX * 2;
  const ph = lines.length * lh + padY * 2;
  const px = cx - pw * 0.5;
  const py = cy - ph * 0.5;

  const textColor = boundText.color || "#161616";
  ctx.fillStyle = isLightColor(textColor) ? "rgba(15, 23, 42, 0.90)" : "rgba(255, 255, 255, 0.94)";
  traceRoundedRectPath(ctx, px, py, pw, ph, 4);
  ctx.fill();
  ctx.strokeStyle = parseColorWithAlpha(lineColor, 0.40);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], cx, py + padY + lh * (i + 0.5));
  }
  ctx.restore();
}

// ---------- Main Renderer ----------

export function renderShapeToContext(ctx, shape, opts = {}) {
  if (!shape) return;
  if (opts.skipTextForId === shape.id && shape.type === "text") return;

  const rng = createSeededRng(getShapeSeed(shape));
  const rough = shape.rough !== false;
  const baseStroke = shape.strokeWidth || 2.6;

  ctx.save();
  ctx.strokeStyle = shape.color || "#0f172a";
  ctx.fillStyle = shape.color || "#0f172a";
  ctx.lineWidth = baseStroke;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // G05: Line / Arrow / Curve / Elbow
  if (shape.type === "line" || shape.type === "arrow") {
    const p0 = { x: shape.x, y: shape.y };
    const p1 = { x: shape.x2, y: shape.y2 };
    let tipAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    let segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);

    if (shape.isElbow) {
      const pts = getElbowPoints(shape);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2] || p0;
      tipAngle = Math.atan2(last.y - prev.y, last.x - prev.x);
      segLen = Math.hypot(last.x - prev.x, last.y - prev.y);
    } else if (shape.control) {
      const c = shape.control;
      if (rough) {
        for (let pass = 0; pass < 2; pass++) {
          const j = pass === 0 ? 1.4 : 0.7;
          ctx.beginPath();
          ctx.moveTo(p0.x + (rng() - 0.5) * j, p0.y + (rng() - 0.5) * j);
          ctx.quadraticCurveTo(c.x + (rng() - 0.5) * j, c.y + (rng() - 0.5) * j, p1.x + (rng() - 0.5) * j, p1.y + (rng() - 0.5) * j);
          ctx.stroke();
        }
      } else {
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.quadraticCurveTo(c.x, c.y, p1.x, p1.y);
        ctx.stroke();
      }
      const tx = p1.x - c.x;
      const ty = p1.y - c.y;
      if (Math.hypot(tx, ty) > 0.5) {
        tipAngle = Math.atan2(ty, tx);
      }
    } else {
      if (rough) {
        drawRoughSegment(ctx, p0.x, p0.y, p1.x, p1.y, rng);
      } else {
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    if (shape.type === "arrow" && segLen > 2) {
      const baseHead = clamp(shape.headSize || Math.max(16, baseStroke * 3.8), shape.isElbow ? 14 : 16, 32);
      const headLen = Math.min(baseHead, segLen * 0.5);
      const spread = shape.isElbow ? 0.44 : (20 * Math.PI) / 180;
      const lx = p1.x - headLen * Math.cos(tipAngle - spread);
      const ly = p1.y - headLen * Math.sin(tipAngle - spread);
      const rx = p1.x - headLen * Math.cos(tipAngle + spread);
      const ry = p1.y - headLen * Math.sin(tipAngle + spread);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(rx, ry);
      ctx.stroke();
    }

    if (shape.boundText?.text && opts.skipTextForId !== shape.id) {
      const mid = getLineMidpoint(shape);
      drawLineLabelPill(ctx, mid.x, mid.y, shape.boundText, shape.color || "#0f172a");
    }

    ctx.restore();
    return;
  }

  // G02: Rectangle (adaptive rounded corners + 45° hatch + bound text)
  if (shape.type === "rect") {
    const { x, y, width: w, height: h } = shape;
    const shortSide = Math.min(w, h);
    const radius = shortSide <= 128 ? clamp(shortSide * 0.25, 1, 32) : 32;
    if (shape.fillHatch) {
      drawHatchFill(ctx, { x, y, width: w, height: h }, shape.color, () => traceRoundedRectPath(ctx, x, y, w, h, radius));
    }
    ctx.lineWidth = Math.max(1.2, baseStroke * 0.85);
    if (rough) {
      for (let pass = 0; pass < 2; pass++) {
        const j = pass === 0 ? 1.5 : 0.75;
        traceRoundedRectPath(
          ctx,
          x + (rng() - 0.5) * j,
          y + (rng() - 0.5) * j,
          w + (rng() - 0.5) * j,
          h + (rng() - 0.5) * j,
          radius
        );
        ctx.stroke();
      }
    } else {
      traceRoundedRectPath(ctx, x, y, w, h, radius);
      ctx.stroke();
    }
    if (shape.boundText?.text && opts.skipTextForId !== shape.id) {
      drawBoundTextCentered(ctx, x + w * 0.5, y + h * 0.5, shape.boundText, shape.color);
    }
    ctx.restore();
    return;
  }

  // G03: Diamond
  if (shape.type === "diamond") {
    const { x, y, width: w, height: h } = shape;
    if (shape.fillHatch) {
      drawHatchFill(ctx, { x, y, width: w, height: h }, shape.color, () => traceDiamondPath(ctx, x, y, w, h));
    }
    ctx.lineWidth = Math.max(1.2, baseStroke * 0.85);
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    if (rough) {
      drawRoughSegment(ctx, cx, y, x + w, cy, rng);
      drawRoughSegment(ctx, x + w, cy, cx, y + h, rng);
      drawRoughSegment(ctx, cx, y + h, x, cy, rng);
      drawRoughSegment(ctx, x, cy, cx, y, rng);
    } else {
      traceDiamondPath(ctx, x, y, w, h);
      ctx.stroke();
    }
    if (shape.boundText?.text && opts.skipTextForId !== shape.id) {
      drawBoundTextCentered(ctx, cx, cy, shape.boundText, shape.color);
    }
    ctx.restore();
    return;
  }

  // G04: Ellipse
  if (shape.type === "ellipse") {
    const { x, y, width: w, height: h } = shape;
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const rx = Math.max(1, w * 0.5);
    const ry = Math.max(1, h * 0.5);
    if (shape.fillHatch) {
      drawHatchFill(ctx, { x, y, width: w, height: h }, shape.color, () => {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      });
    }
    ctx.lineWidth = Math.max(1.2, baseStroke * 0.85);
    if (rough) {
      const steps = 28;
      for (let pass = 0; pass < 2; pass++) {
        const j = pass === 0 ? Math.min(2, Math.min(rx, ry) * 0.04) : Math.min(1, Math.min(rx, ry) * 0.02);
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const px = cx + Math.cos(ang) * (rx + (rng() - 0.5) * j * 2);
          const py = cy + Math.sin(ang) * (ry + (rng() - 0.5) * j * 2);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (shape.boundText?.text && opts.skipTextForId !== shape.id) {
      drawBoundTextCentered(ctx, cx, cy, shape.boundText, shape.color);
    }
    ctx.restore();
    return;
  }

  // G11: Standalone Text
  if (shape.type === "text") {
    const fs = clamp(Number(shape.fontSize) || 20, 12, 160);
    const ff = shape.fontFamily || TEXT_PRESETS[0].fontFamily;
    ctx.font = `600 ${fs}px ${ff}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const lines = String(shape.text || "").split("\n");
    const lh = fs * 1.35;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], shape.x + 6, shape.y + 4 + i * lh);
    }
    ctx.restore();
    return;
  }

  // G07: GraphNode (dark slate fill, colored ring, white bold centered label)
  if (shape.type === "graph-node") {
    const r = shape.radius || Math.min(shape.width || 44, shape.height || 44) * 0.5;
    const cx = shape.x + r;
    const cy = shape.y + r;
    ctx.fillStyle = "rgba(31, 36, 46, 0.85)";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = shape.color || "#2563eb";
    ctx.lineWidth = Math.max(1.5, baseStroke);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    if (opts.skipTextForId !== shape.id && shape.label !== undefined && shape.label !== "") {
      const labelStr = String(shape.label);
      const fs = clamp(Math.round(r * 0.72 * (labelStr.length > 2 ? 0.78 : 1)), 10, 48);
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(labelStr, cx, cy + 0.5);
    }
    ctx.restore();
    return;
  }

  // G10: StepBadge (colored solid fill + 2px near-white ring + white bold integer)
  if (shape.type === "step-badge") {
    const r = shape.radius || 17;
    const cx = shape.x + r;
    const cy = shape.y + r;
    ctx.fillStyle = shape.color || "#dc2626";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.94)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    if (opts.skipTextForId !== shape.id) {
      const numStr = String(shape.number ?? 1);
      const fs = clamp(Math.round(r * 0.88 * (numStr.length > 2 ? 0.72 : 1)), 9, 40);
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(numStr, cx, cy + 0.5);
    }
    ctx.restore();
    return;
  }

  // G06: ArrayStrip (horizontal or vertical, external #EB3333 indices, editable values)
  if (shape.type === "array") {
    const values = Array.isArray(shape.values) && shape.values.length > 0 ? shape.values : [""];
    const n = values.length;
    const cw = shape.cellWidth || ARRAY_DEFAULT_CELL_W;
    const ch = shape.cellHeight || ARRAY_DEFAULT_CELL_H;
    const isVert = Boolean(shape.isVertical);
    const bodyW = isVert ? cw : cw * n;
    const bodyH = isVert ? ch * n : ch;
    const idxOffset = shape.isOneIndexed ? 1 : 0;

    // Outer border
    ctx.strokeStyle = shape.color || "#1e293b";
    ctx.lineWidth = Math.max(1, shape.strokeWidth || 1.5);
    ctx.strokeRect(shape.x, shape.y, bodyW, bodyH);

    // Inner dividers
    ctx.lineWidth = Math.max(1, (shape.strokeWidth || 1.5) * 0.85);
    for (let i = 1; i < n; i++) {
      ctx.beginPath();
      if (isVert) {
        const y = shape.y + i * ch;
        ctx.moveTo(shape.x, y);
        ctx.lineTo(shape.x + bodyW, y);
      } else {
        const x = shape.x + i * cw;
        ctx.moveTo(x, shape.y);
        ctx.lineTo(x, shape.y + bodyH);
      }
      ctx.stroke();
    }

    const valFs = clamp(Math.round(ch * 0.52), 11, 48);
    const idxFs = clamp(Math.round(ch * 0.42), 11, 36);
    const bandSize = getArrayIndexBandSize(shape);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let i = 0; i < n; i++) {
      const cx = isVert ? shape.x + cw * 0.5 : shape.x + (i + 0.5) * cw;
      const cy = isVert ? shape.y + (i + 0.5) * ch : shape.y + ch * 0.5;

      // External index
      ctx.fillStyle = "#EB3333";
      ctx.font = `700 ${idxFs}px ui-monospace, Consolas, monospace`;
      if (isVert) {
        ctx.fillText(String(i + idxOffset), shape.x - 4 - bandSize * 0.5, cy);
      } else {
        ctx.fillText(String(i + idxOffset), cx, shape.y - 4 - bandSize * 0.5);
      }

      // Cell value
      const editingThisCell = opts.skipCell && opts.skipCell.shapeId === shape.id && opts.skipCell.col === i;
      const val = String(values[i] ?? "");
      if (!editingThisCell && val !== "") {
        ctx.save();
        ctx.beginPath();
        const cellX = isVert ? shape.x : shape.x + i * cw;
        const cellY = isVert ? shape.y + i * ch : shape.y;
        ctx.rect(cellX + 2, cellY + 2, cw - 4, ch - 4);
        if (typeof ctx.clip === "function") ctx.clip();

        const fitFs = val.length > 3 ? Math.max(10, Math.round(valFs * (3.2 / val.length))) : valFs;
        ctx.fillStyle = "#EB3333";
        ctx.font = `500 ${fitFs}px ui-monospace, Consolas, "Microsoft YaHei", monospace`;
        ctx.fillText(val, cx, cy);
        ctx.restore();
      }
    }
    ctx.restore();
    return;
  }

  // G08: Matrix / Table (headers + corner i\j + rendered cell values!)
  if (shape.type === "matrix") {
    const rows = Math.max(1, shape.rows || 4);
    const cols = Math.max(1, shape.cols || 5);
    const rhW = shape.rowHeaderWidth ?? MATRIX_ROW_HEADER_W;
    const cw = shape.cellWidth || MATRIX_DEFAULT_CELL_W;
    const ch = shape.cellHeight || MATRIX_DEFAULT_CELL_H;
    const totalW = rhW + cols * cw;
    const totalH = (rows + 1) * ch;
    const idxOffset = shape.isOneIndexed ? 1 : 0;

    // 12% gray header fill
    ctx.fillStyle = "rgba(148, 163, 184, 0.16)";
    ctx.fillRect(shape.x, shape.y, totalW, ch);
    ctx.fillRect(shape.x, shape.y + ch, rhW, rows * ch);

    // Outer border
    ctx.strokeStyle = shape.color || "#1e293b";
    ctx.lineWidth = Math.max(1, shape.strokeWidth || 1.5);
    ctx.strokeRect(shape.x, shape.y, totalW, totalH);

    // Inner grid lines
    ctx.lineWidth = Math.max(1, (shape.strokeWidth || 1.5) * 0.85);
    for (let c = 1; c < cols; c++) {
      const x = shape.x + rhW + c * cw;
      ctx.beginPath();
      ctx.moveTo(x, shape.y);
      ctx.lineTo(x, shape.y + totalH);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      const y = shape.y + (r + 1) * ch;
      ctx.beginPath();
      ctx.moveTo(shape.x, y);
      ctx.lineTo(shape.x + totalW, y);
      ctx.stroke();
    }

    // Header separator lines (emphasized)
    ctx.lineWidth = Math.max(1.2, (shape.strokeWidth || 1.5) * 1.2);
    ctx.beginPath();
    ctx.moveTo(shape.x + rhW, shape.y);
    ctx.lineTo(shape.x + rhW, shape.y + totalH);
    ctx.moveTo(shape.x, shape.y + ch);
    ctx.lineTo(shape.x + totalW, shape.y + ch);
    ctx.stroke();

    // Corner label i \ j
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#64748b";
    ctx.font = `600 ${clamp(Math.round(ch * 0.36), 10, 18)}px ui-monospace, Consolas, monospace`;
    ctx.fillText("i\\j", shape.x + rhW * 0.5, shape.y + ch * 0.5);

    const hdrFs = clamp(Math.round(ch * 0.48), 11, 32);
    const valFs = clamp(Math.round(ch * 0.50), 11, 36);

    // Column headers
    ctx.fillStyle = "#EB3333";
    ctx.font = `700 ${hdrFs}px ui-monospace, Consolas, monospace`;
    for (let c = 0; c < cols; c++) {
      ctx.fillText(String(c + idxOffset), shape.x + rhW + (c + 0.5) * cw, shape.y + ch * 0.5);
    }
    // Row headers
    for (let r = 0; r < rows; r++) {
      ctx.fillText(String(r + idxOffset), shape.x + rhW * 0.5, shape.y + (r + 1.5) * ch);
    }

    // Data cell values (MUST render all non-empty values including "0"!)
    const cells = Array.isArray(shape.cells) ? shape.cells : [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const editingThisCell =
          opts.skipCell &&
          opts.skipCell.shapeId === shape.id &&
          opts.skipCell.row === r &&
          opts.skipCell.col === c;
        const val = String(cells[r]?.[c] ?? "");
        if (!editingThisCell && val !== "") {
          const cellX = shape.x + rhW + c * cw;
          const cellY = shape.y + (r + 1) * ch;
          ctx.save();
          ctx.beginPath();
          ctx.rect(cellX + 2, cellY + 2, cw - 4, ch - 4);
          if (typeof ctx.clip === "function") ctx.clip();

          const fitFs = val.length > 3 ? Math.max(10, Math.round(valFs * (3.4 / val.length))) : valFs;
          ctx.fillStyle = "#EB3333";
          ctx.font = `500 ${fitFs}px ui-monospace, Consolas, "Microsoft YaHei", monospace`;
          ctx.fillText(val, cellX + cw * 0.5, cellY + ch * 0.5);
          ctx.restore();
        }
      }
    }
    ctx.restore();
    return;
  }

  // G12: WebCard (static snapshot view on canvas)
  if (shape.type === "web-card") {
    const { x, y, width: w, height: h } = shape;
    const hh = shape.headerHeight || WEB_CARD_HEADER_H;

    // Card frame
    ctx.fillStyle = "#ffffff";
    traceRoundedRectPath(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Capsule header (44px)
    ctx.save();
    traceRoundedRectPath(ctx, x, y, w, hh, 10);
    ctx.fillStyle = "#0f172a";
    ctx.fill();
    ctx.fillRect(x, y + hh - 10, w, 10);
    ctx.restore();

    ctx.fillStyle = "#f8fafc";
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let hostLabel = shape.title || "互动课件";
    try {
      if (shape.url) hostLabel = `${shape.title || "网页"} · ${new URL(shape.url).hostname}`;
    } catch {}
    ctx.fillText(hostLabel.slice(0, 48), x + 14, y + hh * 0.5);

    // Activate pill (64×22)
    const btnW = 64;
    const btnH = 22;
    const btnX = x + w - btnW - 12;
    const btnY = y + (hh - btnH) * 0.5;
    ctx.fillStyle = "#2563eb";
    traceRoundedRectPath(ctx, btnX, btnY, btnW, btnH, 6);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = '600 11px sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("激活", btnX + btnW * 0.5, btnY + btnH * 0.5);

    // Content area: snapshot bitmap or readable placeholder
    const bodyX = x;
    const bodyY = y + hh;
    const bodyW = w;
    const bodyH = Math.max(20, h - hh);
    const snapBitmap = shape.snapshotBlobId && opts.bitmapCache ? opts.bitmapCache.get(shape.snapshotBlobId) : null;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bodyX + 1, bodyY, bodyW - 2, bodyH - 1);
    if (typeof ctx.clip === "function") ctx.clip();
    if (snapBitmap) {
      ctx.drawImage(snapBitmap, bodyX, bodyY, bodyW, bodyH);
    } else {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(bodyX, bodyY, bodyW, bodyH);
      ctx.fillStyle = "#64748b";
      ctx.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(shape.url || "双击或点击「激活」打开网页课件", bodyX + bodyW * 0.5, bodyY + bodyH * 0.5);
    }

    // Render card-local annotations for active URL (offset by scrollX/scrollY)
    const cardAnns = shape.annotationsByUrl?.[shape.url];
    if (Array.isArray(cardAnns) && cardAnns.length > 0) {
      ctx.translate(bodyX - (shape.scrollX || 0), bodyY - (shape.scrollY || 0));
      for (const st of cardAnns) {
        if (st.points && st.points.length > 0) {
          ctx.strokeStyle = st.color || "#dc2626";
          ctx.lineWidth = st.width || 3;
          ctx.globalAlpha = st.alpha ?? 1;
          ctx.beginPath();
          ctx.moveTo(st.points[0].x, st.points[0].y);
          for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x, st.points[i].y);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  ctx.restore();
}

// ---------- Exact Geometric Hit-Testing (Section 2.2, R01, G03, G04) ----------

export function hitTestSingleShape(shape, wx, wy, tolerance = 10, opts = {}) {
  if (!shape) return false;
  const forEraser = Boolean(opts.forEraser);
  const b = getShapeBounds(shape);
  const pad = tolerance + Math.max(4, (shape.strokeWidth || 2.6) * 0.5);

  if (wx < b.x - pad || wx > b.x + b.width + pad || wy < b.y - pad || wy > b.y + b.height + pad) {
    // Still check line label pill if line has boundText
    if ((shape.type === "line" || shape.type === "arrow") && shape.boundText?.text) {
      const mid = getLineMidpoint(shape);
      const fs = shape.boundText.fontSize || 18;
      const hw = Math.max(20, shape.boundText.text.length * fs * 0.4) + 10;
      const hh = fs * 0.8 + 8;
      if (Math.abs(wx - mid.x) <= hw && Math.abs(wy - mid.y) <= hh) return true;
    }
    return false;
  }

  // G05: Line / Arrow / Curve / Elbow — NEVER match diagonal bbox corner (R01)!
  if (shape.type === "line" || shape.type === "arrow") {
    const tol = (shape.strokeWidth || 2.6) + tolerance + 4;
    const tolSq = tol * tol;
    if (shape.isElbow) {
      const pts = getElbowPoints(shape);
      for (let i = 1; i < pts.length; i++) {
        if (pointToSegmentDistSq(wx, wy, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y).distSq <= tolSq) {
          return true;
        }
      }
      return false;
    }
    if (shape.control) {
      const p0 = { x: shape.x, y: shape.y };
      const p1 = { x: shape.x2, y: shape.y2 };
      let prev = p0;
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const cur = evalQuadBezier(p0, shape.control, p1, i / steps);
        if (pointToSegmentDistSq(wx, wy, prev.x, prev.y, cur.x, cur.y).distSq <= tolSq) return true;
        prev = cur;
      }
      return false;
    }
    return pointToSegmentDistSq(wx, wy, shape.x, shape.y, shape.x2, shape.y2).distSq <= tolSq;
  }

  // G07 / G10: Circles
  if (shape.type === "graph-node" || shape.type === "step-badge") {
    const r = shape.radius || b.width * 0.5;
    const cx = shape.x + r;
    const cy = shape.y + r;
    return Math.hypot(wx - cx, wy - cy) <= r + 3 + (forEraser ? tolerance : 0);
  }

  // G03: Diamond (exact Manhattan norm; corners of bbox do NOT hit!)
  if (shape.type === "diamond") {
    const rx = Math.max(1, b.width * 0.5);
    const ry = Math.max(1, b.height * 0.5);
    const cx = b.x + rx;
    const cy = b.y + ry;
    if (forEraser && !shape.fillHatch) {
      const pts = [
        [cx, b.y],
        [b.x + b.width, cy],
        [cx, b.y + b.height],
        [b.x, cy]
      ];
      const tolSq = (tolerance + (shape.strokeWidth || 2.6)) ** 2;
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[(i + 1) % 4];
        if (pointToSegmentDistSq(wx, wy, ax, ay, bx, by).distSq <= tolSq) return true;
      }
      return false;
    }
    const norm = Math.abs(wx - cx) / (rx + 4) + Math.abs(wy - cy) / (ry + 4);
    return norm <= 1;
  }

  // G04: Ellipse (exact ellipse equation; corners of bbox do NOT hit!)
  if (shape.type === "ellipse") {
    const rx = Math.max(1, b.width * 0.5);
    const ry = Math.max(1, b.height * 0.5);
    const cx = b.x + rx;
    const cy = b.y + ry;
    const dOut = ((wx - cx) / (rx + tolerance * 0.5)) ** 2 + ((wy - cy) / (ry + tolerance * 0.5)) ** 2;
    if (dOut > 1) return false;
    if (forEraser && !shape.fillHatch && rx > tolerance && ry > tolerance) {
      const dIn = ((wx - cx) / Math.max(1, rx - tolerance)) ** 2 + ((wy - cy) / Math.max(1, ry - tolerance)) ** 2;
      return dIn >= 1;
    }
    return true;
  }

  // G02: Rectangle (hollow eraser only hits border)
  if (shape.type === "rect" && forEraser && !shape.fillHatch) {
    const tol = tolerance + (shape.strokeWidth || 2.6);
    const onLeft = Math.abs(wx - b.x) <= tol && wy >= b.y - tol && wy <= b.y + b.height + tol;
    const onRight = Math.abs(wx - (b.x + b.width)) <= tol && wy >= b.y - tol && wy <= b.y + b.height + tol;
    const onTop = Math.abs(wy - b.y) <= tol && wx >= b.x - tol && wx <= b.x + b.width + tol;
    const onBot = Math.abs(wy - (b.y + b.height)) <= tol && wx >= b.x - tol && wx <= b.x + b.width + tol;
    return onLeft || onRight || onTop || onBot;
  }

  // Text, Array, Matrix, WebCard, Filled Rect
  return wx >= b.x - 4 && wx <= b.x + b.width + 4 && wy >= b.y - 4 && wy <= b.y + b.height + 4;
}

/**
 * Hit-test array of shapes: non-line shapes first (top-to-bottom), then lines (Section 2.2).
 */
export function hitTestShape(shapes, wx, wy, tolerance = 10, includeLocked = false) {
  // Pass 1: non-line shapes in reverse paint order
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (!includeLocked && s.locked) continue;
    if (s.type === "line" || s.type === "arrow") continue;
    if (hitTestSingleShape(s, wx, wy, tolerance)) return s;
  }
  // Pass 2: line/arrow shapes in reverse paint order
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (!includeLocked && s.locked) continue;
    if (s.type !== "line" && s.type !== "arrow") continue;
    if (hitTestSingleShape(s, wx, wy, tolerance)) return s;
  }
  return null;
}

export function hitTestArrayCell(shape, wx, wy) {
  if (!shape || shape.type !== "array") return null;
  const n = Math.max(1, shape.values?.length || 1);
  const cw = shape.cellWidth || ARRAY_DEFAULT_CELL_W;
  const ch = shape.cellHeight || ARRAY_DEFAULT_CELL_H;
  const bodyW = shape.isVertical ? cw : cw * n;
  const bodyH = shape.isVertical ? ch * n : ch;
  if (wx < shape.x || wx > shape.x + bodyW || wy < shape.y || wy > shape.y + bodyH) return null;
  const idx = shape.isVertical
    ? clamp(Math.floor((wy - shape.y) / ch), 0, n - 1)
    : clamp(Math.floor((wx - shape.x) / cw), 0, n - 1);
  return { row: 0, col: idx };
}

export function hitTestMatrixCell(shape, wx, wy) {
  if (!shape || shape.type !== "matrix") return null;
  const rows = Math.max(1, shape.rows || 4);
  const cols = Math.max(1, shape.cols || 5);
  const rhW = shape.rowHeaderWidth ?? MATRIX_ROW_HEADER_W;
  const cw = shape.cellWidth || MATRIX_DEFAULT_CELL_W;
  const ch = shape.cellHeight || MATRIX_DEFAULT_CELL_H;
  const dataX = shape.x + rhW;
  const dataY = shape.y + ch;
  if (wx < dataX || wx > dataX + cols * cw || wy < dataY || wy > dataY + rows * ch) return null;
  const col = clamp(Math.floor((wx - dataX) / cw), 0, cols - 1);
  const row = clamp(Math.floor((wy - dataY) / ch), 0, rows - 1);
  return { row, col };
}

export function getCellWorldRect(shape, row, col) {
  if (shape.type === "array") {
    const cw = shape.cellWidth || ARRAY_DEFAULT_CELL_W;
    const ch = shape.cellHeight || ARRAY_DEFAULT_CELL_H;
    return {
      x: shape.isVertical ? shape.x : shape.x + col * cw,
      y: shape.isVertical ? shape.y + col * ch : shape.y,
      width: cw,
      height: ch
    };
  }
  if (shape.type === "matrix") {
    const rhW = shape.rowHeaderWidth ?? MATRIX_ROW_HEADER_W;
    const cw = shape.cellWidth || MATRIX_DEFAULT_CELL_W;
    const ch = shape.cellHeight || MATRIX_DEFAULT_CELL_H;
    return {
      x: shape.x + rhW + col * cw,
      y: shape.y + (row + 1) * ch,
      width: cw,
      height: ch
    };
  }
  return getShapeBounds(shape);
}

// ---------- Transforms (Move & Resize) ----------

export function moveShapeBy(shape, origin, dx, dy) {
  if (shape.type === "line" || shape.type === "arrow") {
    shape.x = origin.x + dx;
    shape.y = origin.y + dy;
    shape.x2 = origin.x2 + dx;
    shape.y2 = origin.y2 + dy;
    if (origin.control) {
      shape.control = { x: origin.control.x + dx, y: origin.control.y + dy };
    }
  } else {
    shape.x = origin.x + dx;
    shape.y = origin.y + dy;
  }
}

export function applyBoxTransformToShape(shape, origin, oldBox, newBox) {
  const safeOldW = Math.max(1, oldBox.width);
  const safeOldH = Math.max(1, oldBox.height);
  const sx = newBox.width / safeOldW;
  const sy = newBox.height / safeOldH;
  const mapX = (px) => newBox.x + (px - oldBox.x) * sx;
  const mapY = (py) => newBox.y + (py - oldBox.y) * sy;

  if (shape.type === "line" || shape.type === "arrow") {
    shape.x = mapX(origin.x);
    shape.y = mapY(origin.y);
    shape.x2 = mapX(origin.x2);
    shape.y2 = mapY(origin.y2);
    if (origin.control) {
      shape.control = { x: mapX(origin.control.x), y: mapY(origin.control.y) };
    }
    return;
  }

  if (shape.type === "graph-node" || shape.type === "step-badge") {
    const minR = shape.type === "step-badge" ? 10 : 12;
    const maxR = shape.type === "step-badge" ? 60 : 100;
    const origR = origin.radius || (shape.type === "step-badge" ? 17 : 22);
    const origCx = origin.x + origR;
    const origCy = origin.y + origR;
    const nextR = clamp(origR * Math.min(sx, sy), minR, maxR);
    const nextCx = mapX(origCx);
    const nextCy = mapY(origCy);
    shape.radius = nextR;
    shape.x = nextCx - nextR;
    shape.y = nextCy - nextR;
    shape.width = nextR * 2;
    shape.height = nextR * 2;
    return;
  }

  if (shape.type === "array") {
    const n = Math.max(1, origin.values?.length || 1);
    const nx = mapX(origin.x);
    const ny = mapY(origin.y);
    const origB = getShapeBounds(origin);
    const nw = origB.width * sx;
    const nh = origB.height * sy;
    const cw = clamp(origin.isVertical ? nw : nw / n, 20, 300);
    const ch = clamp(origin.isVertical ? nh / n : nh, 16, 200);
    shape.x = nx;
    shape.y = ny;
    shape.cellWidth = cw;
    shape.cellHeight = ch;
    shape.width = origin.isVertical ? cw : cw * n;
    shape.height = origin.isVertical ? ch * n : ch;
    return;
  }

  if (shape.type === "matrix") {
    const rows = Math.max(1, origin.rows || 4);
    const cols = Math.max(1, origin.cols || 5);
    const rhW = origin.rowHeaderWidth ?? MATRIX_ROW_HEADER_W;
    const origB = getShapeBounds(origin);
    const nw = origB.width * sx;
    const nh = origB.height * sy;
    const cw = clamp((nw - rhW) / cols, 24, 300);
    const ch = clamp(nh / (rows + 1), 20, 200);
    shape.x = mapX(origin.x);
    shape.y = mapY(origin.y);
    shape.cellWidth = cw;
    shape.cellHeight = ch;
    shape.width = rhW + cols * cw;
    shape.height = (rows + 1) * ch;
    return;
  }

  if (shape.type === "text") {
    const origFs = origin.fontSize || 20;
    const nextFs = clamp(Math.round(origFs * sy), 12, 160);
    shape.x = mapX(origin.x);
    shape.y = mapY(origin.y);
    shape.fontSize = nextFs;
    const dims = measureTextDimensions(shape.text, nextFs, shape.fontFamily);
    shape.width = dims.width;
    shape.height = dims.height;
    return;
  }

  const origB = getShapeBounds(origin);
  const clean = (v) => Math.round(v * 1e6) / 1e6;
  shape.x = clean(mapX(origin.x));
  shape.y = clean(mapY(origin.y));
  shape.width = Math.max(10, clean(origB.width * sx));
  shape.height = Math.max(10, clean(origB.height * sy));
}

export function resizeShapeByHandle(shape, origin, handle, dx, dy, minSize = 10) {
  if (shape.type === "line" || shape.type === "arrow") {
    if (handle === "end" || handle === "se" || handle === "ne") {
      shape.x2 = origin.x2 + dx;
      shape.y2 = origin.y2 + dy;
    } else {
      shape.x = origin.x + dx;
      shape.y = origin.y + dy;
    }
    return;
  }
  const origB = getShapeBounds(origin);
  let nextX = origB.x;
  let nextY = origB.y;
  let nextW = origB.width;
  let nextH = origB.height;
  if (handle.includes("e")) nextW = Math.max(minSize, origB.width + dx);
  if (handle.includes("w")) {
    nextW = Math.max(minSize, origB.width - dx);
    nextX = origB.x + (origB.width - nextW);
  }
  if (handle.includes("s")) nextH = Math.max(minSize, origB.height + dy);
  if (handle.includes("n")) {
    nextH = Math.max(minSize, origB.height - dy);
    nextY = origB.y + (origB.height - nextH);
  }
  applyBoxTransformToShape(shape, origin, origB, { x: nextX, y: nextY, width: nextW, height: nextH });
}
