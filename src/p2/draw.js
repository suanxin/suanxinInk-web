// SPDX-License-Identifier: Apache-2.0

import { P2 } from "./config.js";
import { strokeRadius } from "../core/geometry.js";

const TAU = Math.PI * 2;

export function fillPaper(ctx, canvas) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = P2.paperColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

export function fillPaperRect(ctx, rect, dpr) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = P2.paperColor;
  ctx.fillRect(rect.left * dpr, rect.top * dpr, (rect.right - rect.left) * dpr, (rect.bottom - rect.top) * dpr);
  ctx.restore();
}

function traceFlatOutline(ctx, outline) {
  const count = outline.length / 2;
  if (count < 3) return false;
  const startX = (outline[0] + outline[2]) * 0.5;
  const startY = (outline[1] + outline[3]) * 0.5;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let index = 1; index < count; index++) {
    const currentX = outline[index * 2];
    const currentY = outline[index * 2 + 1];
    const nextIndex = (index + 1) % count;
    const nextX = outline[nextIndex * 2];
    const nextY = outline[nextIndex * 2 + 1];
    ctx.quadraticCurveTo(currentX, currentY, (currentX + nextX) * 0.5, (currentY + nextY) * 0.5);
  }
  ctx.quadraticCurveTo(outline[0], outline[1], startX, startY);
  ctx.closePath();
  return true;
}

function traceObjectOutline(ctx, outline) {
  const count = outline.length;
  if (count < 3) return false;
  const startX = (outline[0].x + outline[1].x) * 0.5;
  const startY = (outline[0].y + outline[1].y) * 0.5;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let index = 1; index < count; index++) {
    const current = outline[index];
    const next = outline[(index + 1) % count];
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) * 0.5, (current.y + next.y) * 0.5);
  }
  ctx.quadraticCurveTo(outline[0].x, outline[0].y, startX, startY);
  ctx.closePath();
  return true;
}

export function drawFlatStroke(ctx, stroke) {
  ctx.fillStyle = stroke.color;
  if (traceFlatOutline(ctx, stroke.outline)) ctx.fill();
}

export function drawActiveInk(ctx, active) {
  if (!active) return;
  ctx.fillStyle = active.color;
  if (active.outline && active.outline.length >= 3 && traceObjectOutline(ctx, active.outline)) {
    ctx.fill();
    return;
  }
  const dot = active.smoothed && active.smoothed[0];
  if (!dot) return;
  ctx.beginPath();
  ctx.arc(dot.x, dot.y, strokeRadius(dot.pressure, active.width), 0, TAU);
  ctx.fill();
}
