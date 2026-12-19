// SPDX-License-Identifier: Apache-2.0

/**
 * P7 Teaching Geometry & Algorithm Primitives Engine (zero external dependencies).
 * Supports:
 *  - Standard geometry: line, arrow, rect, ellipse, text
 *  - Algorithm teaching primitives: array (with indices), matrix (DP grid), graph-node (auto-numbered)
 *  - Deterministic hand-drawn (Rough-inspired) or crisp vector rendering
 *  - Hit testing, selection handles, and move/resize transforms
 */

export const PAPER_TEMPLATES = Object.freeze({
  dot: { id: "dot", label: "点阵纸", bg: "#f7f4ec", line: "rgba(100, 116, 139, 0.20)" },
  grid: { id: "grid", label: "方格纸", bg: "#ffffff", line: "rgba(148, 163, 184, 0.28)" },
  ruled: { id: "ruled", label: "横线纸", bg: "#fdfbf7", line: "rgba(96, 165, 250, 0.28)" },
  blank: { id: "blank", label: "纯白纸", bg: "#ffffff", line: "transparent" },
  chalkboard: { id: "chalkboard", label: "黑板", bg: "#183329", line: "rgba(255, 255, 255, 0.08)" }
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(id) {
  let h = 2166136261;
  const s = String(id || "shape");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getShapeBounds(shape) {
  if (!shape) return { x: 0, y: 0, width: 0, height: 0 };
  if (shape.type === "line" || shape.type === "arrow") {
    const minX = Math.min(shape.x, shape.x2);
    const minY = Math.min(shape.y, shape.y2);
    return {
      x: minX,
      y: minY,
      width: Math.max(12, Math.abs(shape.x2 - shape.x)),
      height: Math.max(12, Math.abs(shape.y2 - shape.y))
    };
  }
  return {
    x: shape.x,
    y: shape.y,
    width: Math.max(16, shape.width || 60),
    height: Math.max(16, shape.height || 40)
  };
}

export function createArrayPrimitive(cx, cy, values = ["3", "1", "4", "1", "5", "9"], color = "#1e293b") {
  const cellW = 52;
  const cellH = 44;
  const width = values.length * cellW;
  const height = cellH + 22; // extra space for index row
  return {
    id: `arr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "array",
    x: Math.round(cx - width * 0.5),
    y: Math.round(cy - height * 0.5),
    width,
    height,
    color,
    strokeWidth: 2.2,
    values: [...values]
  };
}

export function createMatrixPrimitive(cx, cy, rows = 4, cols = 5, color = "#1e293b") {
  const cell = 44;
  const width = cols * cell + 28;
  const height = rows * cell + 28;
  const cells = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ""));
  return {
    id: `mat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "matrix",
    x: Math.round(cx - width * 0.5),
    y: Math.round(cy - height * 0.5),
    width,
    height,
    rows,
    cols,
    color,
    strokeWidth: 2,
    cells
  };
}

export function createGraphNodePrimitive(cx, cy, label = "1", color = "#2563eb") {
  const size = 54;
  return {
    id: `node_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "graph-node",
    x: Math.round(cx - size * 0.5),
    y: Math.round(cy - size * 0.5),
    width: size,
    height: size,
    color,
    strokeWidth: 2.5,
    label: String(label)
  };
}

export function createTextPrimitive(x, y, text = "文字标注", color = "#0f172a", fontSize = 20) {
  const lines = String(text).split("\n");
  const maxLen = Math.max(2, ...lines.map((l) => l.length));
  const width = Math.max(80, Math.round(maxLen * fontSize * 0.72 + 16));
  const height = Math.max(32, Math.round(lines.length * fontSize * 1.35 + 10));
  return {
    id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "text",
    x: Math.round(x),
    y: Math.round(y),
    width,
    height,
    text: String(text),
    fontSize,
    color,
    strokeWidth: 2
  };
}

function drawRoughLine(ctx, x1, y1, x2, y2, rng, roughness = 1.1) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const jitter = Math.min(2.6, dist * 0.012) * roughness;
  for (let pass = 0; pass < 2; pass++) {
    const mx = (x1 + x2) * 0.5 + (rng() - 0.5) * jitter * 2;
    const my = (y1 + y2) * 0.5 + (rng() - 0.5) * jitter * 2;
    ctx.beginPath();
    ctx.moveTo(x1 + (rng() - 0.5) * jitter, y1 + (rng() - 0.5) * jitter);
    ctx.quadraticCurveTo(mx, my, x2 + (rng() - 0.5) * jitter, y2 + (rng() - 0.5) * jitter);
    ctx.stroke();
  }
}

export function renderShapeToContext(ctx, shape) {
  if (!shape) return;
  const rng = mulberry32(hashSeed(shape.id));
  const rough = shape.rough !== false;

  ctx.save();
  ctx.strokeStyle = shape.color || "#0f172a";
  ctx.fillStyle = shape.color || "#0f172a";
  ctx.lineWidth = shape.strokeWidth || 2.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (shape.type === "line" || shape.type === "arrow") {
    if (rough) {
      drawRoughLine(ctx, shape.x, shape.y, shape.x2, shape.y2, rng);
    } else {
      ctx.beginPath();
      ctx.moveTo(shape.x, shape.y);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.stroke();
    }
    if (shape.type === "arrow") {
      const angle = Math.atan2(shape.y2 - shape.y, shape.x2 - shape.x);
      const headLen = Math.max(12, (shape.strokeWidth || 2.5) * 4.5);
      const a1 = angle - Math.PI / 6;
      const a2 = angle + Math.PI / 6;
      ctx.beginPath();
      ctx.moveTo(shape.x2 - headLen * Math.cos(a1), shape.y2 - headLen * Math.sin(a1));
      ctx.lineTo(shape.x2, shape.y2);
      ctx.lineTo(shape.x2 - headLen * Math.cos(a2), shape.y2 - headLen * Math.sin(a2));
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (shape.type === "rect") {
    const { x, y, width: w, height: h } = shape;
    if (rough) {
      drawRoughLine(ctx, x, y, x + w, y, rng);
      drawRoughLine(ctx, x + w, y, x + w, y + h, rng);
      drawRoughLine(ctx, x + w, y + h, x, y + h, rng);
      drawRoughLine(ctx, x, y + h, x, y, rng);
    } else {
      ctx.strokeRect(x, y, w, h);
    }
    ctx.restore();
    return;
  }

  if (shape.type === "ellipse") {
    const cx = shape.x + shape.width * 0.5;
    const cy = shape.y + shape.height * 0.5;
    const rx = Math.max(4, Math.abs(shape.width * 0.5));
    const ry = Math.max(4, Math.abs(shape.height * 0.5));
    const passes = rough ? 2 : 1;
    for (let p = 0; p < passes; p++) {
      const jx = rough ? (rng() - 0.5) * 2.2 : 0;
      const jy = rough ? (rng() - 0.5) * 2.2 : 0;
      ctx.beginPath();
      ctx.ellipse(cx + jx, cy + jy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (shape.type === "text") {
    const fontSize = shape.fontSize || 20;
    ctx.font = `600 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = "top";
    const lines = String(shape.text || "").split("\n");
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], shape.x + 6, shape.y + 4 + i * fontSize * 1.35);
    }
    ctx.restore();
    return;
  }

  if (shape.type === "graph-node") {
    const cx = shape.x + shape.width * 0.5;
    const cy = shape.y + shape.height * 0.5;
    const r = Math.max(12, Math.min(shape.width, shape.height) * 0.5);
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = shape.color || "#2563eb";
    ctx.lineWidth = shape.strokeWidth || 2.5;
    ctx.stroke();

    ctx.fillStyle = shape.color || "#2563eb";
    ctx.font = `700 ${Math.max(14, Math.round(r * 0.72))}px ui-monospace, Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(shape.label ?? "1"), cx, cy + 1);
    ctx.restore();
    return;
  }

  if (shape.type === "array") {
    const vals = Array.isArray(shape.values) && shape.values.length > 0 ? shape.values : ["0", "0", "0", "0"];
    const idxH = 22;
    const cellW = shape.width / vals.length;
    const cellH = Math.max(24, shape.height - idxH);

    // Background box
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(shape.x, shape.y + idxH, shape.width, cellH);
    ctx.strokeStyle = shape.color || "#1e293b";
    ctx.lineWidth = shape.strokeWidth || 2.2;
    ctx.strokeRect(shape.x, shape.y + idxH, shape.width, cellH);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < vals.length; i++) {
      const cx = shape.x + i * cellW;
      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(cx, shape.y + idxH);
        ctx.lineTo(cx, shape.y + idxH + cellH);
        ctx.stroke();
      }
      // Index label above cell
      ctx.fillStyle = "#64748b";
      ctx.font = `600 12px ui-monospace, Consolas, monospace`;
      ctx.fillText(String(i), cx + cellW * 0.5, shape.y + idxH * 0.5);

      // Value inside cell
      ctx.fillStyle = shape.color || "#1e293b";
      ctx.font = `700 ${Math.max(13, Math.min(20, Math.round(cellH * 0.44)))}px ui-monospace, Consolas, monospace`;
      ctx.fillText(String(vals[i]), cx + cellW * 0.5, shape.y + idxH + cellH * 0.5);
    }
    ctx.restore();
    return;
  }

  if (shape.type === "matrix") {
    const rows = Math.max(1, shape.rows || 4);
    const cols = Math.max(1, shape.cols || 5);
    const header = 24;
    const gridW = Math.max(24, shape.width - header);
    const gridH = Math.max(24, shape.height - header);
    const cellW = gridW / cols;
    const cellH = gridH / rows;
    const gx = shape.x + header;
    const gy = shape.y + header;

    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.fillRect(gx, gy, gridW, gridH);
    ctx.strokeStyle = shape.color || "#1e293b";
    ctx.lineWidth = shape.strokeWidth || 2;
    ctx.strokeRect(gx, gy, gridW, gridH);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 12px ui-monospace, Consolas, monospace";

    for (let c = 0; c < cols; c++) {
      const x = gx + c * cellW;
      if (c > 0) {
        ctx.beginPath();
        ctx.moveTo(x, gy);
        ctx.lineTo(x, gy + gridH);
        ctx.stroke();
      }
      ctx.fillStyle = "#64748b";
      ctx.fillText(String(c), x + cellW * 0.5, shape.y + header * 0.5);
    }
    for (let r = 0; r < rows; r++) {
      const y = gy + r * cellH;
      if (r > 0) {
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.lineTo(gx + gridW, y);
        ctx.stroke();
      }
      ctx.fillStyle = "#64748b";
      ctx.fillText(String(r), shape.x + header * 0.5, y + cellH * 0.5);
    }
    ctx.restore();
    return;
  }

  ctx.restore();
}

export function hitTestShape(shapes, wx, wy, pad = 8) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    const b = getShapeBounds(s);
    if (
      wx >= b.x - pad &&
      wx <= b.x + b.width + pad &&
      wy >= b.y - pad &&
      wy <= b.y + b.height + pad
    ) {
      return s;
    }
  }
  return null;
}

export function moveShapeBy(shape, origin, dx, dy) {
  if (shape.type === "line" || shape.type === "arrow") {
    shape.x = origin.x + dx;
    shape.y = origin.y + dy;
    shape.x2 = origin.x2 + dx;
    shape.y2 = origin.y2 + dy;
  } else {
    shape.x = origin.x + dx;
    shape.y = origin.y + dy;
  }
}

export function resizeShapeByHandle(shape, origin, handle, dx, dy, minSize = 28) {
  if (shape.type === "line" || shape.type === "arrow") {
    if (handle === "se" || handle === "ne") {
      shape.x2 = origin.x2 + dx;
      shape.y2 = origin.y2 + dy;
    } else {
      shape.x = origin.x + dx;
      shape.y = origin.y + dy;
    }
    return;
  }
  let nextX = origin.x;
  let nextY = origin.y;
  let nextW = origin.width;
  let nextH = origin.height;
  if (handle === "se" || handle === "ne") nextW = Math.max(minSize, origin.width + dx);
  else {
    nextW = Math.max(minSize, origin.width - dx);
    nextX = origin.x + (origin.width - nextW);
  }
  if (handle === "se" || handle === "sw") nextH = Math.max(minSize, origin.height + dy);
  else {
    nextH = Math.max(minSize, origin.height - dy);
    nextY = origin.y + (origin.height - nextH);
  }
  shape.x = nextX;
  shape.y = nextY;
  shape.width = nextW;
  shape.height = nextH;
}
