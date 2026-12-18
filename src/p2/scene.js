// SPDX-License-Identifier: Apache-2.0

import { GEOMETRY } from "../config.js";
import { outlineFromSmoothed, streamlinePoints } from "../core/geometry.js";
import { mulberry32 } from "../core/stress.js";
import { P2 } from "./config.js";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function boundsFromFlat(outline) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let index = 0; index < outline.length; index += 2) {
    const x = outline[index];
    const y = outline[index + 1];
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return { left, top, right, bottom };
}

export function boundsIntersect(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

function regionFor(distribution, width, height) {
  if (distribution === "broad") {
    return { left: -1.5 * width, top: -1.5 * height, right: 1.5 * width, bottom: 1.5 * height };
  }
  return { left: -width / 2, top: -height / 2, right: width / 2, bottom: height / 2 };
}

/** Deterministic world-space synthetic history. */
function createSceneSetup(options) {
  const {
    count,
    distribution = "dense",
    seed = P2.sceneSeed,
    width = P2.canvasWidth,
    height = P2.canvasHeight,
    strokeWidth = P2.strokeWidth,
    colors = P2.colors
  } = options;
  const safeCount = Math.max(0, Math.floor(count || 0));
  const region = regionFor(distribution, width, height);
  const margin = Math.min(24, width * 0.05, height * 0.05);
  const random = mulberry32(seed);
  const hotspots = [
    { x: -width * 0.24, y: -height * 0.12 },
    { x: width * 0.22, y: height * 0.06 },
    { x: width * 0.02, y: height * 0.28 }
  ];
  return { safeCount, distribution, seed, width, height, strokeWidth, colors, region, margin, random, hotspots };
}

function* generateSceneStrokes(setup) {
  const { safeCount, distribution, width, height, strokeWidth, colors, region, margin, random, hotspots } = setup;
  for (let index = 0; index < safeCount; index++) {
    const sampleCount = 10 + Math.floor(random() * 17);
    const color = colors[index % colors.length];
    let x;
    let y;
    if (distribution === "localized" && random() < 0.78) {
      const hotspot = hotspots[Math.floor(random() * hotspots.length)];
      const radius = Math.min(width, height) * 0.22;
      x = hotspot.x + (random() - 0.5) * radius;
      y = hotspot.y + (random() - 0.5) * radius;
    } else {
      x = region.left + margin + random() * Math.max(1, region.right - region.left - margin * 2);
      y = region.top + margin + random() * Math.max(1, region.bottom - region.top - margin * 2);
    }
    x = clamp(x, region.left + margin, region.right - margin);
    y = clamp(y, region.top + margin, region.bottom - margin);
    let angle = random() * Math.PI * 2;
    const curvature = (random() - 0.5) * 0.42;
    const step = Math.min(width, height) * (0.012 + random() * 0.018);
    const phase = random() * Math.PI * 2;
    const basePressure = 0.25 + random() * 0.4;
    const raw = [];
    for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex++) {
      const pressure = clamp(basePressure + Math.sin(sampleIndex * 0.55 + phase) * 0.22 + (random() - 0.5) * 0.10, 0.05, 0.98);
      raw.push({ x, y, pressure });
      angle += curvature * (0.5 + random()) + (random() - 0.5) * 0.10;
      const stepLength = step * (0.55 + random() * 0.5);
      let nextX = x + Math.cos(angle) * stepLength;
      let nextY = y + Math.sin(angle) * stepLength;
      if (nextX < region.left + margin || nextX > region.right - margin) {
        angle = Math.PI - angle;
        nextX = clamp(nextX, region.left + margin, region.right - margin);
      }
      if (nextY < region.top + margin || nextY > region.bottom - margin) {
        angle = -angle;
        nextY = clamp(nextY, region.top + margin, region.bottom - margin);
      }
      x = nextX;
      y = nextY;
    }
    const smoothed = streamlinePoints(raw, GEOMETRY.streamline);
    const outlineObjects = outlineFromSmoothed(smoothed, strokeWidth);
    const outline = new Float32Array(outlineObjects.length * 2);
    for (let pointIndex = 0; pointIndex < outlineObjects.length; pointIndex++) {
      outline[pointIndex * 2] = outlineObjects[pointIndex].x;
      outline[pointIndex * 2 + 1] = outlineObjects[pointIndex].y;
    }
    yield {
      id: index,
      color,
      width: strokeWidth,
      outline,
      bounds: boundsFromFlat(outline),
      pointCount: outlineObjects.length
    };
  }
}

function sceneStats(setup, outlineBytes, outlinePoints) {
  return {
    count: setup.safeCount,
    distribution: setup.distribution,
    seed: setup.seed,
    width: setup.width,
    height: setup.height,
    strokeWidth: setup.strokeWidth,
    outlineBytes,
    outlinePoints
  };
}

export function buildScene(options) {
  const startedAt = performance.now();
  const setup = createSceneSetup(options);
  const strokes = new Array(setup.safeCount);
  let outlineBytes = 0;
  let outlinePoints = 0;
  for (const stroke of generateSceneStrokes(setup)) {
    strokes[stroke.id] = stroke;
    outlineBytes += stroke.outline.byteLength;
    outlinePoints += stroke.pointCount;
  }
  return {
    strokes,
    generationMs: performance.now() - startedAt,
    stats: sceneStats(setup, outlineBytes, outlinePoints)
  };
}

function defaultYield() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Same scene as buildScene, with explicit main-thread yields between generation chunks. */
export async function buildSceneChunked(options, config = {}) {
  const { chunkSize = 250, yieldFn = defaultYield } = config;
  const startedAt = performance.now();
  const setup = createSceneSetup(options);
  const strokes = new Array(setup.safeCount);
  let outlineBytes = 0;
  let outlinePoints = 0;
  let maxChunkMs = 0;
  let chunkCount = 0;
  let chunkStartedAt = performance.now();
  let processedInChunk = 0;
  for (const stroke of generateSceneStrokes(setup)) {
    strokes[stroke.id] = stroke;
    outlineBytes += stroke.outline.byteLength;
    outlinePoints += stroke.pointCount;
    processedInChunk += 1;
    if (processedInChunk >= chunkSize) {
      maxChunkMs = Math.max(maxChunkMs, performance.now() - chunkStartedAt);
      chunkCount += 1;
      await yieldFn();
      chunkStartedAt = performance.now();
      processedInChunk = 0;
    }
  }
  if (processedInChunk > 0) {
    maxChunkMs = Math.max(maxChunkMs, performance.now() - chunkStartedAt);
    chunkCount += 1;
  }
  return {
    strokes,
    generationMs: performance.now() - startedAt,
    maxChunkMs,
    chunkCount,
    chunkSize,
    stats: sceneStats(setup, outlineBytes, outlinePoints)
  };
}

function cellKey(cx, cy) {
  return (cx + 100000) * 200000 + (cy + 100000);
}

/** Uniform world-space grid. Queries are sorted so paint order matches scene order. */
export class SpatialGrid {
  constructor(strokes, cellSize = P2.gridCellSize) {
    const startedAt = performance.now();
    this.cellSize = cellSize;
    this.strokes = strokes;
    this.cells = new Map();
    this.seen = new Uint32Array(strokes.length);
    this.stamp = 0;
    for (let index = 0; index < strokes.length; index++) {
      const bounds = strokes[index].bounds;
      const minX = Math.floor(bounds.left / cellSize);
      const maxX = Math.floor(bounds.right / cellSize);
      const minY = Math.floor(bounds.top / cellSize);
      const maxY = Math.floor(bounds.bottom / cellSize);
      for (let cy = minY; cy <= maxY; cy++) {
        for (let cx = minX; cx <= maxX; cx++) {
          const key = cellKey(cx, cy);
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
          }
          bucket.push(index);
        }
      }
    }
    this.buildMs = performance.now() - startedAt;
  }

  query(rect, out = []) {
    out.length = 0;
    const cellSize = this.cellSize;
    const minX = Math.floor(rect.left / cellSize);
    const maxX = Math.floor(rect.right / cellSize);
    const minY = Math.floor(rect.top / cellSize);
    const maxY = Math.floor(rect.bottom / cellSize);
    const stamp = ++this.stamp;
    const seen = this.seen;
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.cells.get(cellKey(cx, cy));
        if (!bucket) continue;
        for (let index = 0; index < bucket.length; index++) {
          const id = bucket[index];
          if (seen[id] === stamp) continue;
          seen[id] = stamp;
          if (!boundsIntersect(this.strokes[id].bounds, rect)) continue;
          out.push(id);
        }
      }
    }
    out.sort((a, b) => a - b);
    return out;
  }
}