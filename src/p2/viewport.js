// SPDX-License-Identifier: Apache-2.0

export function makeViewport(cx = 0, cy = 0, zoom = 1) {
  return { cx, cy, zoom };
}

export function cloneViewport(viewport) {
  return { cx: viewport.cx, cy: viewport.cy, zoom: viewport.zoom };
}

export function visibleWorldRect(viewport, width, height) {
  const halfWidth = width / (2 * viewport.zoom);
  const halfHeight = height / (2 * viewport.zoom);
  return {
    left: viewport.cx - halfWidth,
    top: viewport.cy - halfHeight,
    right: viewport.cx + halfWidth,
    bottom: viewport.cy + halfHeight
  };
}

export function worldToScreen(x, y, viewport, width, height) {
  return {
    x: (x - viewport.cx) * viewport.zoom + width / 2,
    y: (y - viewport.cy) * viewport.zoom + height / 2
  };
}

export function screenToWorld(x, y, viewport, width, height) {
  return {
    x: (x - width / 2) / viewport.zoom + viewport.cx,
    y: (y - height / 2) / viewport.zoom + viewport.cy
  };
}

export function applyViewportTransform(ctx, viewport, width, height, dpr) {
  const scale = viewport.zoom * dpr;
  ctx.setTransform(
    scale, 0, 0, scale,
    (width / 2 - viewport.cx * viewport.zoom) * dpr,
    (height / 2 - viewport.cy * viewport.zoom) * dpr
  );
}

export function screenRectToWorldRect(rect, viewport, width, height) {
  const topLeft = screenToWorld(rect.left, rect.top, viewport, width, height);
  const bottomRight = screenToWorld(rect.right, rect.bottom, viewport, width, height);
  return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
}

export function sameViewport(a, b, epsilon = 1e-6) {
  if (!a || !b) return false;
  return Math.abs(a.cx - b.cx) <= epsilon &&
    Math.abs(a.cy - b.cy) <= epsilon &&
    Math.abs(a.zoom - b.zoom) <= epsilon;
}

export function intersectRect(a, b) {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

/** Where a cached viewport bitmap lands in the destination viewport. */
export function mapViewportRect(sourceViewport, destViewport, width, height) {
  const scale = destViewport.zoom / sourceViewport.zoom;
  const imageWidth = width * scale;
  const imageHeight = height * scale;
  const centerX = (sourceViewport.cx - destViewport.cx) * destViewport.zoom + width / 2;
  const centerY = (sourceViewport.cy - destViewport.cy) * destViewport.zoom + height / 2;
  return {
    left: centerX - imageWidth / 2,
    top: centerY - imageHeight / 2,
    right: centerX + imageWidth / 2,
    bottom: centerY + imageHeight / 2
  };
}

/** Snap the viewport translation to whole device pixels; all strategies share this view. */
export function snapViewport(viewport, width, height, dpr) {
  const e = Math.round((width / 2 - viewport.cx * viewport.zoom) * dpr);
  const f = Math.round((height / 2 - viewport.cy * viewport.zoom) * dpr);
  return {
    cx: (width / 2 - e / dpr) / viewport.zoom,
    cy: (height / 2 - f / dpr) / viewport.zoom,
    zoom: viewport.zoom
  };
}

export function easeInOutCubic(t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Return disjoint screen rectangles covering viewport minus covered. */
export function subtractRect(viewportRect, coveredRect) {
  const left = Math.max(viewportRect.left, coveredRect.left);
  const top = Math.max(viewportRect.top, coveredRect.top);
  const right = Math.min(viewportRect.right, coveredRect.right);
  const bottom = Math.min(viewportRect.bottom, coveredRect.bottom);
  if (right <= left || bottom <= top) return [viewportRect];
  const strips = [];
  if (top > viewportRect.top) {
    strips.push({ left: viewportRect.left, top: viewportRect.top, right: viewportRect.right, bottom: top });
  }
  if (bottom < viewportRect.bottom) {
    strips.push({ left: viewportRect.left, top: bottom, right: viewportRect.right, bottom: viewportRect.bottom });
  }
  if (left > viewportRect.left) {
    strips.push({ left: viewportRect.left, top, right: left, bottom });
  }
  if (right < viewportRect.right) {
    strips.push({ left: right, top, right: viewportRect.right, bottom });
  }
  return strips;
}
