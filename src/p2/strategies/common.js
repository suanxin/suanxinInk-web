// SPDX-License-Identifier: Apache-2.0

import { P2 } from "../config.js";
import { applyViewportTransform, screenRectToWorldRect, visibleWorldRect } from "../viewport.js";
import { boundsIntersect } from "../scene.js";
import { drawActiveInk, drawFlatStroke, fillPaper } from "../draw.js";

export function fullScreenRect(width, height) {
  return { left: 0, top: 0, right: width, bottom: height };
}

/** Draw visible strokes clipped to a CSS screen rectangle. Assumes ctx is on a canvas of the lab size. */
export function drawVisibleScreenRect(ctx, scene, dynamicStrokes, viewport, width, height, dpr, screenRect) {
  if (!screenRect || screenRect.right <= screenRect.left || screenRect.bottom <= screenRect.top) return 0;
  const worldRect = screenRectToWorldRect(screenRect, viewport, width, height);
  const ids = scene.grid.query(worldRect);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath();
  ctx.rect(screenRect.left * dpr, screenRect.top * dpr, (screenRect.right - screenRect.left) * dpr, (screenRect.bottom - screenRect.top) * dpr);
  ctx.clip();
  applyViewportTransform(ctx, viewport, width, height, dpr);
  for (let index = 0; index < ids.length; index++) {
    drawFlatStroke(ctx, scene.strokes[ids[index]]);
  }
  let dynamicCount = 0;
  for (let index = 0; index < dynamicStrokes.length; index++) {
    const stroke = dynamicStrokes[index];
    if (boundsIntersect(stroke.bounds, worldRect)) {
      drawFlatStroke(ctx, stroke);
      dynamicCount += 1;
    }
  }
  ctx.restore();
  return ids.length + dynamicCount;
}

export function drawFullViewport(ctx, scene, dynamicStrokes, viewport, width, height, dpr) {
  return drawVisibleScreenRect(ctx, scene, dynamicStrokes, viewport, width, height, dpr, fullScreenRect(width, height));
}

export function drawActiveOnTop(ctx, active, viewport, width, height, dpr) {
  if (!active) return;
  ctx.save();
  applyViewportTransform(ctx, viewport, width, height, dpr);
  drawActiveInk(ctx, active);
  ctx.restore();
}

export function countVisible(scene, dynamicStrokes, viewport, width, height) {
  const worldRect = visibleWorldRect(viewport, width, height);
  const ids = scene.grid.query(worldRect);
  let count = ids.length;
  for (let index = 0; index < dynamicStrokes.length; index++) {
    if (boundsIntersect(dynamicStrokes[index].bounds, worldRect)) count += 1;
  }
  return count;
}

export { fillPaper };
export function countVisibleInScreenRects(scene, dynamicStrokes, viewport, width, height, rects) {
  let count = 0;
  for (const rect of rects) {
    if (rect.right <= rect.left || rect.bottom <= rect.top) continue;
    const worldRect = screenRectToWorldRect(rect, viewport, width, height);
    count += scene.grid.query(worldRect).length;
    for (let index = 0; index < dynamicStrokes.length; index++) {
      if (boundsIntersect(dynamicStrokes[index].bounds, worldRect)) count += 1;
    }
  }
  return count;
}

/** Temporary low-resolution full viewport for gesture frames; never used after settle. */
export function drawLowResViewport(ctx, canvas, scene, dynamicStrokes, viewport, width, height, dpr, preview) {
  const previewCanvas = preview.canvas;
  const previewCtx = preview.ctx;
  const targetWidth = Math.max(1, Math.round(width * dpr * preview.scale));
  const targetHeight = Math.max(1, Math.round(height * dpr * preview.scale));
  if (previewCanvas.width !== targetWidth || previewCanvas.height !== targetHeight) {
    previewCanvas.width = targetWidth;
    previewCanvas.height = targetHeight;
  }
  fillPaper(previewCtx, previewCanvas);
  drawVisibleScreenRect(previewCtx, scene, dynamicStrokes, viewport, width, height, dpr * preview.scale, fullScreenRect(width, height));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "low";
  ctx.drawImage(previewCanvas, 0, 0, canvas.width, canvas.height);
  ctx.restore();
}
