// SPDX-License-Identifier: Apache-2.0

import { computeStrokeBBox, renderStrokeToContext } from "../p3/band-model.js";
import { PAPER_TEMPLATES, getShapeVisualBounds, renderShapeToContext } from "./shapes.js";

const BACKUP_SCHEMA = "suanxin-ink-backup-v1";
const PAPER_BG = "#f7f4ec";
const MAX_PNG_DIM = 4096;

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read blob"));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl) {
  const str = String(dataUrl || "");
  const commaIdx = str.indexOf(",");
  if (commaIdx < 0) throw new Error("Invalid data URL");
  const header = str.slice(0, commaIdx);
  const b64 = str.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mime = mimeMatch ? mimeMatch[1] : "application/octet-stream";

  const binary = typeof atob === "function"
    ? atob(b64)
    : Buffer.from(b64, "base64").toString("binary");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Serialize all URL pages and referenced media blobs into a portable JSON backup object.
 */
export async function exportStorageToBackupJson(storage) {
  const pages = await storage.listPages();
  const blobIds = new Set();

  for (const pageRecord of pages) {
    const boardPages = pageRecord.boardPages || [];
    for (const bp of boardPages) {
      for (const img of bp.images || []) {
        if (img && img.blobId) blobIds.add(img.blobId);
      }
      for (const sh of bp.shapes || []) {
        if (sh && sh.snapshotBlobId) blobIds.add(sh.snapshotBlobId);
      }
    }
  }

  const blobs = {};
  for (const blobId of blobIds) {
    const blob = await storage.getBlob(blobId);
    if (!blob) continue;
    if (typeof FileReader !== "undefined") {
      blobs[blobId] = await blobToDataUrl(blob);
    } else {
      const ab = await blob.arrayBuffer();
      const b64 = Buffer.from(ab).toString("base64");
      blobs[blobId] = `data:${blob.type || "application/octet-stream"};base64,${b64}`;
    }
  }

  return {
    schema: BACKUP_SCHEMA,
    exportedAt: new Date().toISOString(),
    pageCount: pages.length,
    blobCount: Object.keys(blobs).length,
    pages,
    blobs
  };
}

/**
 * Validate and restore a JSON backup object into storage (IndexedDB or memory).
 */
export async function importBackupJsonToStorage(storage, payload) {
  if (!payload || payload.schema !== BACKUP_SCHEMA || !Array.isArray(payload.pages)) {
    throw new Error("无效的算心墨迹备份文件格式（schema 不匹配）");
  }

  let importedBlobs = 0;
  const blobsObj = payload.blobs && typeof payload.blobs === "object" ? payload.blobs : {};
  for (const [blobId, dataUrl] of Object.entries(blobsObj)) {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) continue;
    const blob = dataUrlToBlob(dataUrl);
    await storage.saveBlob(blobId, blob);
    importedBlobs += 1;
  }

  let importedPages = 0;
  for (const record of payload.pages) {
    if (!record || typeof record.urlKey !== "string" || !record.urlKey) continue;
    await storage.savePage(record.urlKey, {
      webStrokes: Array.isArray(record.webStrokes) ? record.webStrokes : [],
      webShapes: Array.isArray(record.webShapes) ? record.webShapes : [],
      boardPages: Array.isArray(record.boardPages) && record.boardPages.length > 0 ? record.boardPages : undefined,
      activeBoardIndex: Number.isInteger(record.activeBoardIndex) ? record.activeBoardIndex : 0
    });
    importedPages += 1;
  }

  return { importedPages, importedBlobs };
}

/**
 * Compute world-space content bounding box for a whiteboard page (strokes + pasted images).
 */
export function computeWhiteboardPageBounds(page, fallbackWidth = 1280, fallbackHeight = 720) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const strokes = page?.strokes || [];
  for (const s of strokes) {
    const b = s.bbox || computeStrokeBBox(s.points, (s.width || 4) + 4);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  const shapes = page?.shapes || [];
  for (const sh of shapes) {
    const b = getShapeVisualBounds(sh);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  const images = page?.images || [];
  for (const img of images) {
    if (img.x < minX) minX = img.x;
    if (img.y < minY) minY = img.y;
    if (img.x + img.width > maxX) maxX = img.x + img.width;
    if (img.y + img.height > maxY) maxY = img.y + img.height;
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, width: fallbackWidth, height: fallbackHeight, empty: true };
  }

  const pad = 48;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  return {
    minX,
    minY,
    width: Math.max(320, Math.ceil(maxX - minX)),
    height: Math.max(240, Math.ceil(maxY - minY)),
    empty: false
  };
}

/**
 * Render a whiteboard page (paper bg, dot grid, images, and smooth strokes) into a crisp PNG Blob.
 */
export async function exportWhiteboardPageToPngBlob(page, bitmapCache, options = {}) {
  const bounds = computeWhiteboardPageBounds(page, options.fallbackWidth || 1280, options.fallbackHeight || 720);
  const maxSide = Math.max(bounds.width, bounds.height);
  const scale = Math.min(options.scale ?? 2, MAX_PNG_DIM / Math.max(1, maxSide));
  const pw = Math.max(1, Math.round(bounds.width * scale));
  const ph = Math.max(1, Math.round(bounds.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = pw;
  canvas.height = ph;
  const ctx = canvas.getContext("2d");

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const tpl = PAPER_TEMPLATES[page?.paperTemplate] || PAPER_TEMPLATES.dot;
  ctx.fillStyle = tpl.bg;
  ctx.fillRect(0, 0, bounds.width, bounds.height);

  // Subtle dot grid aligned to world coordinates
  const step = 32;
  const startX = ((-bounds.minX % step) + step) % step;
  const startY = ((-bounds.minY % step) + step) % step;
  ctx.fillStyle = "rgba(100, 116, 139, 0.18)";
  for (let x = startX; x < bounds.width; x += step) {
    for (let y = startY; y < bounds.height; y += step) {
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }

  ctx.save();
  ctx.translate(-bounds.minX, -bounds.minY);
  for (const img of page?.images || []) {
    const bmp = bitmapCache?.get?.(img.blobId);
    if (bmp) {
      ctx.drawImage(bmp, img.x, img.y, img.width, img.height);
    }
  }
  for (const sh of page?.shapes || []) {
    renderShapeToContext(ctx, sh, { bitmapCache });
  }
  for (const s of page?.strokes || []) {
    renderStrokeToContext(ctx, s);
  }
  ctx.restore();

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error("Canvas toBlob returned null"));
    }, "image/png");
  });
}

export function triggerFileDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}
