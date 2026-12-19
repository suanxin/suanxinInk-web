// SPDX-License-Identifier: Apache-2.0

/**
 * Pure helper to convert CSS-pixel viewport selection box into captureVisibleTab image pixel coordinates.
 */
export function computeCaptureCropRect(selection, imageWidth, imageHeight, viewportWidth, viewportHeight) {
  const safeVw = Math.max(1, Number(viewportWidth) || 1);
  const safeVh = Math.max(1, Number(viewportHeight) || 1);
  const scaleX = imageWidth / safeVw;
  const scaleY = imageHeight / safeVh;

  const rawX = Math.min(selection.x1, selection.x2);
  const rawY = Math.min(selection.y1, selection.y2);
  const rawW = Math.abs(selection.x2 - selection.x1);
  const rawH = Math.abs(selection.y2 - selection.y1);

  const sx = Math.max(0, Math.min(imageWidth - 1, Math.round(rawX * scaleX)));
  const sy = Math.max(0, Math.min(imageHeight - 1, Math.round(rawY * scaleY)));
  const sw = Math.max(1, Math.min(imageWidth - sx, Math.round(rawW * scaleX)));
  const sh = Math.max(1, Math.min(imageHeight - sy, Math.round(rawH * scaleY)));

  return { sx, sy, sw, sh };
}
