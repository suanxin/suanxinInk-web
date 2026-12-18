// SPDX-License-Identifier: Apache-2.0

import { RENDER } from "../config.js";
import { strokeRadius } from "../core/geometry.js";

const TAU = Math.PI * 2;

function traceOutline(ctx, outline) {
  const count = outline.length;
  const first = outline[0];
  const second = outline[1];
  const startX = (first.x + second.x) * 0.5;
  const startY = (first.y + second.y) * 0.5;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let index = 1; index < count; index++) {
    const current = outline[index];
    const next = outline[(index + 1) % count];
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) * 0.5, (current.y + next.y) * 0.5);
  }
  ctx.quadraticCurveTo(outline[0].x, outline[0].y, startX, startY);
  ctx.closePath();
}

function fillOutline(ctx, outline, color) {
  ctx.fillStyle = color;
  traceOutline(ctx, outline);
  ctx.fill();
}

function fillDot(ctx, point, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, TAU);
  ctx.fill();
}

export class Canvas2DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false, desynchronized: RENDER.useDesynchronized });
    if (!this.ctx) throw new Error("Canvas 2D is not available");
    this.contextAttributes = this.ctx.getContextAttributes ? this.ctx.getContextAttributes() : null;
    this.staticCanvas = document.createElement("canvas");
    this.staticCtx = this.staticCanvas.getContext("2d", { alpha: true });
    if (!this.staticCtx) throw new Error("Offscreen scratch canvas 2D is not available");
    this.cssWidth = 0;
    this.cssHeight = 0;
    this.dpr = 1;
  }

  resize(cssWidth, cssHeight, dpr) {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.dpr = Math.max(1, dpr);
    const width = Math.max(1, Math.round(this.cssWidth * this.dpr));
    const height = Math.max(1, Math.round(this.cssHeight * this.dpr));
    this.canvas.width = width;
    this.canvas.height = height;
    this.staticCanvas.width = width;
    this.staticCanvas.height = height;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
  }

  paintPaper(ctx) {
    ctx.save();
    ctx.fillStyle = RENDER.paperColor;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    ctx.fillStyle = RENDER.gridColor;
    ctx.beginPath();
    for (let y = RENDER.gridSpacing * 0.5; y < this.cssHeight; y += RENDER.gridSpacing) {
      for (let x = RENDER.gridSpacing * 0.5; x < this.cssWidth; x += RENDER.gridSpacing) {
        ctx.moveTo(x + RENDER.gridDotRadius, y);
        ctx.arc(x, y, RENDER.gridDotRadius, 0, TAU);
      }
    }
    ctx.fill();
    ctx.restore();
  }

  clearStatic() {
    this.staticCtx.save();
    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.staticCtx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    this.paintPaper(this.staticCtx);
    this.staticCtx.restore();
  }

  drawStrokeOn(ctx, stroke) {
    if (stroke.outline && stroke.outline.length >= 3) {
      fillOutline(ctx, stroke.outline, stroke.color);
      return;
    }
    const dot = stroke.smoothed && stroke.smoothed[0];
    if (dot) fillDot(ctx, dot, strokeRadius(dot.pressure, stroke.width), stroke.color);
  }

  redrawStatic(strokes) {
    this.clearStatic();
    this.staticCtx.save();
    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const stroke of strokes) this.drawStrokeOn(this.staticCtx, stroke);
    this.staticCtx.restore();
  }

  appendToStatic(stroke) {
    this.staticCtx.save();
    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawStrokeOn(this.staticCtx, stroke);
    this.staticCtx.restore();
  }

  blitStatic() {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.drawImage(this.staticCanvas, 0, 0, this.cssWidth, this.cssHeight);
  }

  drawActive(active) {
    if (!active) return;
    if (active.outline && active.outline.length >= 3) {
      fillOutline(this.ctx, active.outline, active.color);
      return;
    }
    const dot = active.smoothed && active.smoothed[0];
    if (dot) fillDot(this.ctx, dot, strokeRadius(dot.pressure, active.width), active.color);
  }

  getInfo() {
    return {
      cssWidth: this.cssWidth,
      cssHeight: this.cssHeight,
      dpr: this.dpr,
      contextAttributes: this.contextAttributes
    };
  }
}
