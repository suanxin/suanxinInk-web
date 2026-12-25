// SPDX-License-Identifier: Apache-2.0

import { LiveFreehandStroke } from "../core/geometry.js";
import { computeStrokeBBox, hitTestStrokesBySegment, renderStrokeToContext } from "../p3/band-model.js";
import { PointerStrokeGuard } from "./input-guard.js";
import {
  PAPER_TEMPLATES,
  TEXT_PRESETS,
  WEB_CARD_HEADER_H,
  closestTOnLine,
  createArrayFromDrag,
  createArrayPrimitive,
  createDiamondPrimitive,
  createEllipsePrimitive,
  createGraphNodePrimitive,
  createLinePrimitive,
  createMatrixFromDrag,
  createMatrixPrimitive,
  createRectPrimitive,
  createStepBadgePrimitive,
  createTextPrimitive,
  createWebCardPrimitive,
  getCellWorldRect,
  getLineMidpoint,
  getShapeBounds,
  getShapeVisualBounds,
  isRectIntersectingViewport,
  hitTestArrayCell,
  hitTestMatrixCell,
  measureTextDimensions,
  migrateLegacyShapes,
  pointToSegmentDistSq,
  renderShapeToContext,
  resolveGeometryStrokeWidth,
  solveControlFromDrag
} from "./shapes.js";
import {
  cloneItemsWithTopology,
  findSnapTarget,
  isConnectableShape,
  unbindMissingTargets,
  updateConnectedLines
} from "./connectors.js";
import {
  applySelectionMove,
  applySelectionResize,
  captureSelectionSnapshot,
  clearUnlockedPage,
  computeSelectionBounds,
  deleteUnlockedSelection,
  getConnectorHandles,
  getItemObject,
  getSelectionHandles,
  hitTestSelectionControl,
  hitTestUnified,
  selectByMarquee,
  toggleLockSelection
} from "./selection.js";
import { InlineTextEditor, nextCellCoord } from "./inline-editor.js";
import { TempInkManager, recognizeInkShape } from "./ink-recognizer.js";
import { WebCardController } from "./web-card.js";

const SHAPE_DRAG_TOOLS = new Set(["line", "arrow", "rect", "diamond", "ellipse", "array", "matrix"]);
const OVERVIEW_MAX_DIM = 2048;
const OVERVIEW_MAX_BYTES = Math.floor(32 * 1024 * 1024 * 0.3);

// Kept exported for backward compatibility with P4/P8 unit tests
export function hitTestImage(images, wx, wy, includeLocked = false) {
  for (let i = images.length - 1; i >= 0; i--) {
    const img = images[i];
    if (!includeLocked && img.locked) continue;
    if (wx >= img.x && wx <= img.x + img.width && wy >= img.y && wy <= img.y + img.height) {
      return img;
    }
  }
  return null;
}

export function hitTestImageHandle(img, wx, wy, handleWorldRadius = 10) {
  if (!img) return null;
  const corners = [
    { name: "nw", x: img.x, y: img.y },
    { name: "ne", x: img.x + img.width, y: img.y },
    { name: "sw", x: img.x, y: img.y + img.height },
    { name: "se", x: img.x + img.width, y: img.y + img.height }
  ];
  for (const c of corners) {
    if (Math.abs(wx - c.x) <= handleWorldRadius && Math.abs(wy - c.y) <= handleWorldRadius) {
      return c.name;
    }
  }
  return null;
}

export function computeResizedImageRect(origin, handle, dx, dy, minSize = 40) {
  const aspect = origin.width / Math.max(1, origin.height);
  let nextW = origin.width;
  if (handle === "se" || handle === "ne") nextW = Math.max(minSize, origin.width + dx);
  else nextW = Math.max(minSize, origin.width - dx);
  const nextH = Math.max(minSize / aspect, nextW / aspect);
  let nextX = origin.x;
  let nextY = origin.y;
  if (handle === "nw" || handle === "sw") nextX = origin.x + (origin.width - nextW);
  if (handle === "nw" || handle === "ne") nextY = origin.y + (origin.height - nextH);
  return { x: nextX, y: nextY, width: nextW, height: nextH };
}

export class InfiniteWhiteboard {
  constructor(options) {
    this.containerEl = options.containerEl;
    this.getToolConfig = options.getToolConfig;
    this.onCommitStrokes = options.onCommitStrokes || (() => {});
    this.onCommitImages = options.onCommitImages || (() => {});
    this.onCommitShapes = options.onCommitShapes || (() => {});
    this.onCommitPage = options.onCommitPage || null;
    this.onViewportChange = options.onViewportChange || (() => {});
    this.onActiveSurface = options.onActiveSurface || (() => {});
    this.onFrameMetrics = options.onFrameMetrics || null;
    this.loadImageBlob = options.loadImageBlob || (async () => null);

    this.viewport = { offsetX: 0, offsetY: 0, zoom: 1 };
    this.strokes = [];
    this.shapes = [];
    this.images = [];
    this.paperTemplate = "dot";
    this.bitmapCache = new Map();

    // Unified selection state (works across strokes, shapes, images)
    this.selection = []; // [{ kind, id }]
    this.selectedImageId = null; // kept synced for backward compat
    this.selectedShapeId = null; // kept synced for backward compat
    this.marqueeRect = null;
    this.dragAction = null; // { mode, pointerId, ... }
    this.snapPreview = null; // { x, y }
    this.lastCreatedCardIdx = 0;

    // Independent counters for GraphNode & StepBadge
    this.nextNodeNumber = 1;
    this.nextStepNumber = 1;
    this.textPresetIndex = 0;

    // Live writing & recognition & temp ink
    this.guard = new PointerStrokeGuard();
    this.activeStroke = null;
    this.activeShape = null;
    this.liveFreehand = new LiveFreehandStroke();
    this.holdAnchor = null;
    this.holdTimer = null;
    this.recognizedShapePreview = null;
    this.tempInk = new TempInkManager(1800, 400);
    this.tempInkRaf = null;

    this.eraserPrev = null;
    this.eraserDirty = false;
    this.panState = null;
    this.spacePressed = false;
    this.laserPoints = [];
    this.laserRaf = null;
    this.liveRaf = null;
    this.lastRenderFrameTime = 0;
    this.isGestureActive = false;
    this.gestureIdleTimer = null;

    // Overview bitmap for ultra-fast pan/zoom on heavy stroke pages
    this.overviewCanvas = document.createElement("canvas");
    this.overviewCtx = this.overviewCanvas.getContext("2d");
    this.overviewBounds = null;
    this.overviewDirty = true;

    if (getComputedStyle(this.containerEl).position === "static") {
      this.containerEl.style.position = "relative";
    }

    this.historyCanvas = document.createElement("canvas");
    this.historyCanvas.className = "sx-wb-history-canvas";
    this.historyCanvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;";
    this.historyCtx = this.historyCanvas.getContext("2d");

    this.canvas = document.createElement("canvas");
    this.canvas.className = "sx-wb-canvas";
    this.canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair;";
    this.ctx = this.canvas.getContext("2d");

    this.containerEl.appendChild(this.historyCanvas);
    this.containerEl.appendChild(this.canvas);

    // Floating Selection Property Bar
    this.propBar = document.createElement("div");
    this.propBar.className = "sx-wb-propbar";
    this.propBar.style.cssText =
      "position:absolute;z-index:20;display:none;align-items:center;gap:4px;padding:4px 6px;" +
      "border-radius:8px;background:rgba(15,23,42,0.92);color:#f8fafc;font-size:11px;" +
      "box-shadow:0 6px 20px rgba(0,0,0,0.28);user-select:none;";
    this.propBar.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.propBar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-prop]");
      if (!btn) return;
      this.handlePropAction(btn.dataset.prop);
    });
    this.containerEl.appendChild(this.propBar);

    // In-place text/cell editor & WebCard overlay
    this.inlineEditor = new InlineTextEditor(this.containerEl);
    this.webCardCtrl = new WebCardController({
      containerEl: this.containerEl,
      worldToScreen: (wx, wy) => this.worldToScreen(wx, wy),
      getZoom: () => this.viewport.zoom,
      getToolConfig: () => this.getToolConfig(),
      onCommitCard: () => {
        this.commitAll();
        this.renderHistory();
      }
    });

    this.cssWidth = 800;
    this.cssHeight = 600;
    this.dpr = Math.max(1, window.devicePixelRatio || 1);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.containerEl);
    this.resize();
    this.bindEvents();
  }

  getPageModel() {
    return { strokes: this.strokes, shapes: this.shapes, images: this.images };
  }

  syncLegacySelectionIds() {
    this.selectedImageId = this.selection.find((r) => r.kind === "image")?.id || null;
    this.selectedShapeId = this.selection.find((r) => r.kind === "shape")?.id || null;
  }

  setSelection(nextSel) {
    this.selection = Array.isArray(nextSel) ? nextSel : [];
    this.syncLegacySelectionIds();
    this.updatePropBar();
    this.renderHistory();
  }

  commitAll() {
    if (this.onCommitPage) {
      this.onCommitPage({
        strokes: structuredClone(this.strokes),
        shapes: structuredClone(this.shapes),
        images: structuredClone(this.images)
      });
    } else {
      this.onCommitStrokes(structuredClone(this.strokes));
      this.onCommitShapes(structuredClone(this.shapes));
      this.onCommitImages(structuredClone(this.images));
    }
  }

  resize() {
    const rect = this.containerEl.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    if (w === this.cssWidth && h === this.cssHeight && dpr === this.dpr && this.canvas.width > 0) {
      return;
    }
    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    this.historyCanvas.width = pw;
    this.historyCanvas.height = ph;
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.renderHistory();
    this.renderLiveFull();
    this.updatePropBar();
    if (this.webCardCtrl.isActive()) this.webCardCtrl.syncBounds();
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.viewport.offsetX) / this.viewport.zoom,
      y: (sy - this.viewport.offsetY) / this.viewport.zoom
    };
  }

  worldToScreen(wx, wy) {
    return {
      sx: wx * this.viewport.zoom + this.viewport.offsetX,
      sy: wy * this.viewport.zoom + this.viewport.offsetY
    };
  }

  setSpacePressed(pressed) {
    this.spacePressed = Boolean(pressed);
    this.canvas.style.cursor = this.spacePressed ? "grab" : "crosshair";
  }

  setZoom(nextZoom, pivotSx = this.cssWidth * 0.5, pivotSy = this.cssHeight * 0.5) {
    const clamped = Math.max(0.25, Math.min(4.0, nextZoom));
    const worldBefore = this.screenToWorld(pivotSx, pivotSy);
    this.viewport.zoom = clamped;
    this.viewport.offsetX = pivotSx - worldBefore.x * clamped;
    this.viewport.offsetY = pivotSy - worldBefore.y * clamped;
    this.markGesture();
    this.onViewportChange({ ...this.viewport });
    this.renderHistory();
    this.updatePropBar();
    if (this.webCardCtrl.isActive()) this.webCardCtrl.syncBounds();
  }

  resetView() {
    this.viewport = { offsetX: 0, offsetY: 0, zoom: 1 };
    this.onViewportChange({ ...this.viewport });
    this.renderHistory();
    this.updatePropBar();
    if (this.webCardCtrl.isActive()) this.webCardCtrl.syncBounds();
  }

  markGesture() {
    this.isGestureActive = true;
    clearTimeout(this.gestureIdleTimer);
    this.gestureIdleTimer = setTimeout(() => {
      this.isGestureActive = false;
      this.renderHistory();
    }, 110);
  }

  syncCountersFromShapes() {
    let maxNode = 0;
    let maxStep = 0;
    for (const s of this.shapes) {
      if (s.type === "graph-node" && /^\d+$/.test(String(s.label || ""))) {
        maxNode = Math.max(maxNode, Number(s.label));
      } else if (s.type === "step-badge" && Number.isFinite(s.number)) {
        maxStep = Math.max(maxStep, s.number);
      }
    }
    this.nextNodeNumber = maxNode + 1;
    this.nextStepNumber = maxStep + 1;
  }

  resetNodeCounter() {
    this.nextNodeNumber = 1;
  }

  resetStepCounter() {
    this.nextStepNumber = 1;
  }

  cycleTextPreset() {
    this.textPresetIndex = (this.textPresetIndex + 1) % TEXT_PRESETS.length;
    return TEXT_PRESETS[this.textPresetIndex];
  }

  async loadPageData(page) {
    this.inlineEditor.commitAndClose();
    this.webCardCtrl.deactivate();
    this.tempInk.clear();
    this.strokes = structuredClone(page?.strokes || []);
    this.shapes = migrateLegacyShapes(structuredClone(page?.shapes || []));
    this.images = structuredClone(page?.images || []);
    this.paperTemplate = page?.paperTemplate && PAPER_TEMPLATES[page.paperTemplate] ? page.paperTemplate : "dot";
    this.viewport = page?.viewport ? { ...page.viewport } : { offsetX: 0, offsetY: 0, zoom: 1 };
    this.selection = [];
    this.syncLegacySelectionIds();
    this.syncCountersFromShapes();
    this.overviewDirty = true;

    const blobIds = new Set();
    for (const img of this.images) if (img.blobId) blobIds.add(img.blobId);
    for (const sh of this.shapes) if (sh.snapshotBlobId) blobIds.add(sh.snapshotBlobId);

    for (const blobId of blobIds) {
      if (this.bitmapCache.has(blobId)) continue;
      const blob = await this.loadImageBlob(blobId);
      if (blob && typeof createImageBitmap === "function") {
        try {
          const bmp = await createImageBitmap(blob);
          this.bitmapCache.set(blobId, bmp);
        } catch {
          // Ignore corrupt blob
        }
      }
    }
    this.updatePropBar();
    this.renderHistory();
    this.clearLive();
  }

  async addPastedImageBlob(blobId, blob) {
    const bmp = await createImageBitmap(blob);
    this.bitmapCache.set(blobId, bmp);

    // Fit within 80% of BOTH visible width and height without upscaling small images (Section 9.1)
    const maxW = (this.cssWidth * 0.80) / this.viewport.zoom;
    const maxH = (this.cssHeight * 0.80) / this.viewport.zoom;
    const scale = Math.min(1, maxW / Math.max(1, bmp.width), maxH / Math.max(1, bmp.height));
    const width = Math.max(40, Math.round(bmp.width * scale));
    const height = Math.max(40, Math.round(bmp.height * scale));
    const center = this.screenToWorld(this.cssWidth * 0.5, this.cssHeight * 0.5);
    const record = {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      blobId,
      naturalWidth: bmp.width,
      naturalHeight: bmp.height,
      x: Math.round(center.x - width * 0.5),
      y: Math.round(center.y - height * 0.5),
      width,
      height,
      locked: false
    };
    this.images.push(record);
    this.setSelection([{ kind: "image", id: record.id }]);
    this.onCommitImages(structuredClone(this.images));
    this.renderHistory();
    return record;
  }

  deleteSelectedImage() {
    if (!this.selectedImageId) return false;
    const before = this.images.length;
    this.images = this.images.filter((i) => i.id !== this.selectedImageId || i.locked);
    this.selection = this.selection.filter((r) => !(r.kind === "image" && r.id === this.selectedImageId));
    this.syncLegacySelectionIds();
    if (this.images.length !== before) {
      unbindMissingTargets(this.shapes, this.images);
      this.commitAll();
      this.updatePropBar();
      this.renderHistory();
      return true;
    }
    return false;
  }

  lockSelectedImage() {
    if (this.selection.length > 0) {
      const ok = toggleLockSelection(this.selection, this.getPageModel());
      if (ok) {
        this.setSelection([]);
        this.commitAll();
        return true;
      }
    }
    return false;
  }

  unlockAllImages() {
    let changed = false;
    for (const img of this.images) {
      if (img.locked) { img.locked = false; changed = true; }
    }
    for (const sh of this.shapes) {
      if (sh.locked) { sh.locked = false; changed = true; }
    }
    for (const st of this.strokes) {
      if (st.locked) { st.locked = false; changed = true; }
    }
    if (changed) {
      this.commitAll();
      this.updatePropBar();
      this.renderHistory();
    }
    return changed;
  }

  deleteSelectedItem() {
    if (this.selection.length === 0) return false;
    const removed = deleteUnlockedSelection(this.selection, this.getPageModel());
    if (removed > 0) {
      this.overviewDirty = true;
      this.setSelection([]);
      this.commitAll();
      return true;
    }
    return false;
  }

  clearUnlocked() {
    const removed = clearUnlockedPage(this.getPageModel());
    if (removed > 0) {
      if (this.shapes.length === 0 && this.strokes.length === 0 && this.images.length === 0) {
        this.resetNodeCounter();
        this.resetStepCounter();
      }
      this.overviewDirty = true;
      this.setSelection([]);
      this.commitAll();
      return true;
    }
    return false;
  }

  cloneSelection(offsetX = 20, offsetY = 20) {
    if (this.selection.length === 0) return false;
    const selStrokes = [];
    const selShapes = [];
    const selImages = [];
    for (const ref of this.selection) {
      const obj = getItemObject(ref, this.getPageModel());
      if (!obj) continue;
      if (ref.kind === "stroke") selStrokes.push(obj);
      else if (ref.kind === "shape") selShapes.push(obj);
      else if (ref.kind === "image") selImages.push(obj);
    }
    const cloned = cloneItemsWithTopology(
      { strokes: selStrokes, shapes: selShapes, images: selImages },
      offsetX,
      offsetY
    );
    this.strokes.push(...cloned.strokes);
    this.shapes.push(...cloned.shapes);
    this.images.push(...cloned.images);
    updateConnectedLines(this.shapes, this.images);
    this.overviewDirty = true;

    const nextSel = [
      ...cloned.strokes.map((s) => ({ kind: "stroke", id: s.id })),
      ...cloned.shapes.map((s) => ({ kind: "shape", id: s.id })),
      ...cloned.images.map((i) => ({ kind: "image", id: i.id }))
    ];
    this.setSelection(nextSel);
    this.commitAll();
    return true;
  }

  toggleSelectionHatch() {
    const targets = this.selection
      .filter((r) => r.kind === "shape")
      .map((r) => getItemObject(r, this.getPageModel()))
      .filter((s) => s && !s.locked && (s.type === "rect" || s.type === "diamond" || s.type === "ellipse"));
    if (targets.length === 0) return false;
    const anyFilled = targets.some((s) => Boolean(s.fillHatch));
    for (const s of targets) s.fillHatch = !anyFilled;
    this.commitAll();
    this.renderHistory();
    this.updatePropBar();
    return true;
  }

  applyColorToSelection(hex) {
    let changed = false;
    for (const ref of this.selection) {
      const obj = getItemObject(ref, this.getPageModel());
      if (!obj || obj.locked || ref.kind === "image") continue;
      if (obj.type === "web-card") continue;
      obj.color = hex;
      changed = true;
    }
    if (changed) {
      this.overviewDirty = true;
      this.commitAll();
      this.renderHistory();
    }
    return changed;
  }

  applyWidthToSelection(width, category = "pen") {
    let changed = false;
    for (const ref of this.selection) {
      const obj = getItemObject(ref, this.getPageModel());
      if (!obj || obj.locked || ref.kind === "image") continue;
      if (ref.kind === "stroke") {
        obj.width = width;
        changed = true;
      } else if (obj.type !== "web-card" && obj.type !== "step-badge" && obj.type !== "text" && obj.type !== "array" && obj.type !== "matrix") {
        obj.strokeWidth = category === "pen" ? resolveGeometryStrokeWidth(width) : width;
        changed = true;
      }
    }
    if (changed) {
      this.overviewDirty = true;
      this.commitAll();
      this.renderHistory();
    }
    return changed;
  }

  setPaperTemplate(templateId) {
    if (!PAPER_TEMPLATES[templateId]) return;
    this.paperTemplate = templateId;
    this.renderHistory();
  }

  insertAlgorithmPrimitive(kind) {
    const center = this.screenToWorld(this.cssWidth * 0.5, this.cssHeight * 0.5);
    const toolCfg = this.getToolConfig();
    const color = toolCfg.color || "#1e293b";
    let shape = null;
    if (kind === "array") {
      shape = createArrayPrimitive(center.x, center.y, ["", "", "", "", "", ""], color);
    } else if (kind === "matrix") {
      shape = createMatrixPrimitive(center.x, center.y, 4, 5, color);
    } else if (kind === "graph-node") {
      shape = createGraphNodePrimitive(center.x, center.y, String(this.nextNodeNumber++), color);
    } else if (kind === "step-badge") {
      shape = createStepBadgePrimitive(center.x, center.y, this.nextStepNumber++, color);
    }
    if (!shape) return null;
    this.shapes.push(shape);
    this.setSelection([{ kind: "shape", id: shape.id }]);
    this.onCommitShapes(structuredClone(this.shapes));
    this.renderHistory();
    return shape;
  }

  insertWebCard(url = "", title = "互动课件") {
    const center = this.screenToWorld(this.cssWidth * 0.5, this.cssHeight * 0.5);
    const w = Math.min(880, Math.max(360, Math.round((this.cssWidth * 0.85) / this.viewport.zoom)));
    const h = Math.min(580, Math.max(260, Math.round((this.cssHeight * 0.80) / this.viewport.zoom)));
    const shift = (this.lastCreatedCardIdx % 5) * 32;
    this.lastCreatedCardIdx++;
    const card = createWebCardPrimitive(center.x - w * 0.5 + shift, center.y - h * 0.5 + shift, url, title, w, h);
    this.shapes.push(card);
    this.setSelection([{ kind: "shape", id: card.id }]);
    this.onCommitShapes(structuredClone(this.shapes));
    this.renderHistory();
    return card;
  }

  insertTextAt(wx, wy, text, color = "#0f172a") {
    const preset = TEXT_PRESETS[this.textPresetIndex];
    const shape = createTextPrimitive(wx, wy, text, color, preset.fontSize, preset.fontFamily, this.ctx);
    this.shapes.push(shape);
    this.setSelection([{ kind: "shape", id: shape.id }]);
    this.onCommitShapes(structuredClone(this.shapes));
    this.renderHistory();
    return shape;
  }

  // ---------- In-Place Editing Launchers (G11, G06, G08, G07, G10, G02-G05) ----------

  openTextEditorForNewText(wx, wy) {
    const toolCfg = this.getToolConfig();
    const preset = TEXT_PRESETS[this.textPresetIndex];
    const tpl = PAPER_TEMPLATES[this.paperTemplate] || PAPER_TEMPLATES.dot;
    const textColor = tpl.dark ? "#f8fafc" : (toolCfg.color || "#0f172a");
    const pt = this.worldToScreen(wx, wy);

    this.inlineEditor.open({
      mode: "new-text",
      shapeId: null,
      multiline: true,
      initialValue: "",
      fontSize: preset.fontSize,
      fontFamily: preset.fontFamily,
      color: textColor,
      background: tpl.dark ? "rgba(15,23,42,0.88)" : "rgba(255,255,255,0.92)",
      zoom: this.viewport.zoom,
      screenX: pt.sx,
      screenY: pt.sy,
      screenWidth: 160,
      screenHeight: Math.round(preset.fontSize * 1.6 * this.viewport.zoom),
      onCommit: (val) => {
        if (!val || !val.trim()) return;
        this.insertTextAt(wx, wy, val, textColor);
      }
    });
  }

  openEditorForShape(shape, cellCoord = null) {
    if (!shape || shape.locked) return;
    const tpl = PAPER_TEMPLATES[this.paperTemplate] || PAPER_TEMPLATES.dot;
    const z = this.viewport.zoom;

    if (shape.type === "web-card") {
      this.webCardCtrl.activate(shape);
      return;
    }

    if (shape.type === "array" || shape.type === "matrix") {
      const coord = cellCoord || { row: 0, col: 0 };
      const rect = getCellWorldRect(shape, coord.row, coord.col);
      const tl = this.worldToScreen(rect.x, rect.y);
      const curVal = shape.type === "array"
        ? String(shape.values[coord.col] ?? "")
        : String(shape.cells[coord.row]?.[coord.col] ?? "");
      const fs = Math.max(12, Math.round(rect.height * 0.50));

      this.inlineEditor.open({
        mode: "cell",
        shapeId: shape.id,
        row: coord.row,
        col: coord.col,
        multiline: false,
        initialValue: curVal,
        fontSize: fs,
        fontFamily: 'ui-monospace, Consolas, "Microsoft YaHei", monospace',
        color: "#EB3333",
        textAlign: "center",
        background: "rgba(255,255,255,0.96)",
        zoom: z,
        screenX: tl.sx + 1,
        screenY: tl.sy + 1,
        screenWidth: Math.max(36, rect.width * z - 2),
        screenHeight: Math.max(24, rect.height * z - 2),
        onCommit: (val) => {
          const changed = shape.type === "array"
            ? shape.values[coord.col] !== val
            : shape.cells[coord.row][coord.col] !== val;
          if (shape.type === "array") {
            shape.values[coord.col] = val;
          } else {
            shape.cells[coord.row][coord.col] = val;
          }
          if (changed) this.onCommitShapes(structuredClone(this.shapes));
          this.renderHistory();
        },
        onNavigate: (key, shiftKey) => {
          const next = nextCellCoord(shape, coord.row, coord.col, key, shiftKey);
          if (next) this.openEditorForShape(shape, next);
        }
      });
      this.renderHistory();
      return;
    }

    if (shape.type === "graph-node" || shape.type === "step-badge") {
      const b = getShapeBounds(shape);
      const tl = this.worldToScreen(b.x, b.y);
      this.inlineEditor.open({
        mode: shape.type,
        shapeId: shape.id,
        multiline: false,
        initialValue: shape.type === "step-badge" ? String(shape.number ?? 1) : String(shape.label ?? ""),
        fontSize: 15,
        color: "#ffffff",
        textAlign: "center",
        background: shape.type === "step-badge" ? (shape.color || "#dc2626") : "rgba(31,36,46,0.95)",
        zoom: z,
        screenX: tl.sx,
        screenY: tl.sy + b.height * z * 0.15,
        screenWidth: Math.max(44, b.width * z),
        screenHeight: Math.max(26, b.height * z * 0.7),
        onCommit: (val) => {
          if (shape.type === "step-badge") {
            const trimmed = val.trim();
            if (/^\d+$/.test(trimmed)) {
              const n = Number(trimmed);
              if (n >= 0 && n <= 0xffffffff) {
                shape.number = n;
                this.onCommitShapes(structuredClone(this.shapes));
              }
            }
          } else {
            shape.label = val;
            this.onCommitShapes(structuredClone(this.shapes));
          }
          this.renderHistory();
        }
      });
      this.renderHistory();
      return;
    }

    if (shape.type === "text") {
      const tl = this.worldToScreen(shape.x, shape.y);
      this.inlineEditor.open({
        mode: "text",
        shapeId: shape.id,
        multiline: true,
        initialValue: shape.text || "",
        fontSize: shape.fontSize || 20,
        fontFamily: shape.fontFamily || TEXT_PRESETS[0].fontFamily,
        color: shape.color || (tpl.dark ? "#f8fafc" : "#0f172a"),
        background: tpl.dark ? "rgba(15,23,42,0.90)" : "rgba(255,255,255,0.95)",
        zoom: z,
        screenX: tl.sx,
        screenY: tl.sy,
        screenWidth: Math.max(120, shape.width * z),
        screenHeight: Math.max(32, shape.height * z),
        onCommit: (val) => {
          if (!val || !val.trim()) {
            this.shapes = this.shapes.filter((s) => s.id !== shape.id);
            unbindMissingTargets(this.shapes, this.images);
            this.setSelection([]);
            this.commitAll();
          } else {
            shape.text = val;
            const dims = measureTextDimensions(val, shape.fontSize, shape.fontFamily, this.ctx);
            shape.width = dims.width;
            shape.height = dims.height;
            updateConnectedLines(this.shapes, this.images);
            this.onCommitShapes(structuredClone(this.shapes));
          }
          this.renderHistory();
        }
      });
      this.renderHistory();
      return;
    }

    // G02/G03/G04 container bound text OR G05 line/arrow edge weight
    const isLine = shape.type === "line" || shape.type === "arrow";
    const anchor = isLine
      ? getLineMidpoint(shape)
      : { x: shape.x + shape.width * 0.5, y: shape.y + shape.height * 0.5 };
    const pt = this.worldToScreen(anchor.x, anchor.y);
    const fs = shape.boundText?.fontSize || (isLine ? 18 : 20);
    const col = shape.boundText?.color || (tpl.dark && !isLine ? "#f8fafc" : "#161616");

    this.inlineEditor.open({
      mode: "bound-text",
      shapeId: shape.id,
      multiline: true,
      initialValue: shape.boundText?.text || "",
      fontSize: fs,
      color: col,
      textAlign: "center",
      background: "rgba(255,255,255,0.95)",
      zoom: z,
      screenX: pt.sx - 64,
      screenY: pt.sy - 18,
      screenWidth: 128,
      screenHeight: 36,
      onCommit: (val) => {
        if (!val || !val.trim()) {
          shape.boundText = null;
        } else {
          shape.boundText = {
            text: val,
            fontSize: fs,
            color: col,
            fontFamily: shape.boundText?.fontFamily || TEXT_PRESETS[0].fontFamily
          };
        }
        this.onCommitShapes(structuredClone(this.shapes));
        this.renderHistory();
      }
    });
    this.renderHistory();
  }

  // ---------- Selection Floating Property Bar ----------

  updatePropBar() {
    if (!this.propBar) return;
    if (this.selection.length === 0) {
      this.propBar.style.display = "none";
      return;
    }
    const page = this.getPageModel();
    const box = computeSelectionBounds(this.selection, page);
    if (!box) {
      this.propBar.style.display = "none";
      return;
    }

    const objs = this.selection.map((r) => getItemObject(r, page)).filter(Boolean);
    const anyLocked = objs.some((o) => Boolean(o.locked));
    const singleShape = this.selection.length === 1 && this.selection[0].kind === "shape" ? objs[0] : null;

    const btns = [];
    if (!anyLocked) {
      if (objs.some((o) => o.type === "rect" || o.type === "diamond" || o.type === "ellipse")) {
        btns.push(`<button data-prop="hatch" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">排线(F)</button>`);
      }
      if (singleShape && (singleShape.type === "line" || singleShape.type === "arrow")) {
        btns.push(`<button data-prop="elbow" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">${singleShape.isElbow ? "直/弧线" : "折线"}</button>`);
        if (singleShape.control) {
          btns.push(`<button data-prop="straighten" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">拉直</button>`);
        }
      }
      if (singleShape && (singleShape.type === "array" || singleShape.type === "matrix")) {
        btns.push(`<button data-prop="indexBase" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">${singleShape.isOneIndexed ? "0起始" : "1起始"}</button>`);
      }
      if (singleShape && singleShape.type !== "web-card") {
        btns.push(`<button data-prop="edit" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">编辑</button>`);
      }
      if (singleShape && singleShape.type === "web-card") {
        btns.push(`<button data-prop="edit" style="background:#2563eb;color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">激活</button>`);
      }
      btns.push(`<button data-prop="clone" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">克隆</button>`);
    }
    btns.push(`<button data-prop="lock" style="background:${anyLocked ? "#f59e0b" : "rgba(255,255,255,0.1)"};color:#fff;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">${anyLocked ? "解锁" : "锁定"}</button>`);
    if (!anyLocked) {
      btns.push(`<button data-prop="delete" style="background:rgba(239,68,68,0.28);color:#fecaca;border:none;border-radius:4px;padding:2px 6px;cursor:pointer;">删</button>`);
    }

    this.propBar.innerHTML = btns.join("");
    this.propBar.style.display = "flex";

    const tl = this.worldToScreen(box.x + box.width * 0.5, box.y);
    const barW = this.propBar.offsetWidth || 220;
    const left = Math.max(8, Math.min(this.cssWidth - barW - 8, Math.round(tl.sx - barW * 0.5)));
    const top = Math.max(8, Math.round(tl.sy - 40));
    this.propBar.style.left = `${left}px`;
    this.propBar.style.top = `${top}px`;
  }

  handlePropAction(prop) {
    const page = this.getPageModel();
    const singleShape = this.selection.length === 1 && this.selection[0].kind === "shape"
      ? getItemObject(this.selection[0], page)
      : null;

    if (prop === "hatch") {
      this.toggleSelectionHatch();
    } else if (prop === "elbow" && singleShape) {
      singleShape.isElbow = !singleShape.isElbow;
      if (singleShape.isElbow) singleShape.control = null;
      this.commitAll();
      this.renderHistory();
      this.updatePropBar();
    } else if (prop === "straighten" && singleShape) {
      singleShape.control = null;
      this.commitAll();
      this.renderHistory();
      this.updatePropBar();
    } else if (prop === "indexBase" && singleShape) {
      singleShape.isOneIndexed = !singleShape.isOneIndexed;
      this.commitAll();
      this.renderHistory();
      this.updatePropBar();
    } else if (prop === "edit" && singleShape) {
      this.openEditorForShape(singleShape);
    } else if (prop === "clone") {
      this.cloneSelection();
    } else if (prop === "lock") {
      toggleLockSelection(this.selection, page);
      this.commitAll();
      this.updatePropBar();
      this.renderHistory();
    } else if (prop === "delete") {
      this.deleteSelectedItem();
    }
  }

  // ---------- Rendering (2-Layer Zero-Lag Architecture) ----------

  rebuildOverviewIfNeeded() {
    if (!this.overviewDirty || this.strokes.length < 250) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of this.strokes) {
      const b = s.bbox || computeStrokeBBox(s.points, (s.width || 4) + 2);
      s.bbox = b;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    if (!Number.isFinite(minX)) {
      this.overviewBounds = null;
      this.overviewDirty = false;
      return;
    }
    const pad = 32;
    const worldW = Math.max(1, maxX - minX + pad * 2);
    const worldH = Math.max(1, maxY - minY + pad * 2);
    const scaleByDim = Math.min(1, OVERVIEW_MAX_DIM / Math.max(worldW, worldH));
    const maxPixels = OVERVIEW_MAX_BYTES / 4;
    const scaleByMem = Math.min(1, Math.sqrt(maxPixels / (worldW * worldH)));
    const scale = Math.max(0.05, Math.min(scaleByDim, scaleByMem));

    const cw = Math.max(1, Math.round(worldW * scale));
    const ch = Math.max(1, Math.round(worldH * scale));
    this.overviewCanvas.width = cw;
    this.overviewCanvas.height = ch;
    const octx = this.overviewCtx;
    octx.setTransform(scale, 0, 0, scale, -(minX - pad) * scale, -(minY - pad) * scale);
    octx.clearRect(minX - pad, minY - pad, worldW, worldH);
    for (const s of this.strokes) renderStrokeToContext(octx, s);
    this.overviewBounds = { minX: minX - pad, minY: minY - pad, width: worldW, height: worldH };
    this.overviewDirty = false;
  }

  render() {
    this.renderHistory();
    this.renderLiveFull();
  }

  renderHistory() {
    const t0 = performance.now();
    const ctx = this.historyCtx;
    const tpl = PAPER_TEMPLATES[this.paperTemplate] || PAPER_TEMPLATES.dot;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = tpl.bg;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    this.drawPaperPattern(ctx, tpl);

    ctx.save();
    ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
    ctx.scale(this.viewport.zoom, this.viewport.zoom);

    const activeEdit = this.inlineEditor.getActiveTarget();
    const renderOpts = {
      bitmapCache: this.bitmapCache,
      skipTextForId: activeEdit && activeEdit.mode !== "cell" ? activeEdit.shapeId : null,
      skipCell: activeEdit && activeEdit.mode === "cell" ? activeEdit : null
    };

    // World-space viewport bounds with generous margin for rough overshoots & labels
    const cullPad = Math.max(64, 48 / this.viewport.zoom);
    const viewMinX = -this.viewport.offsetX / this.viewport.zoom - cullPad;
    const viewMinY = -this.viewport.offsetY / this.viewport.zoom - cullPad;
    const viewMaxX = (this.cssWidth - this.viewport.offsetX) / this.viewport.zoom + cullPad;
    const viewMaxY = (this.cssHeight - this.viewport.offsetY) / this.viewport.zoom + cullPad;

    // 1. Pasted images (viewport-culled)
    for (const img of this.images) {
      if (!isRectIntersectingViewport(img, viewMinX, viewMinY, viewMaxX, viewMaxY)) continue;
      const bmp = this.bitmapCache.get(img.blobId);
      if (bmp) {
        ctx.drawImage(bmp, img.x, img.y, img.width, img.height);
      } else {
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(img.x, img.y, img.width, img.height);
        ctx.strokeStyle = "#94a3b8";
        ctx.strokeRect(img.x, img.y, img.width, img.height);
      }
    }

    // 2. Shapes (viewport-culled; non-line first, then lines so connectors sit cleanly)
    for (const sh of this.shapes) {
      if (sh.type === "line" || sh.type === "arrow") continue;
      if (sh.type === "web-card" && this.webCardCtrl.getActiveCardId() === sh.id) continue;
      const vb = getShapeVisualBounds(sh);
      if (!isRectIntersectingViewport(vb, viewMinX, viewMinY, viewMaxX, viewMaxY)) continue;
      renderShapeToContext(ctx, sh, renderOpts);
    }
    for (const sh of this.shapes) {
      if (sh.type !== "line" && sh.type !== "arrow") continue;
      const vb = getShapeVisualBounds(sh);
      if (!isRectIntersectingViewport(vb, viewMinX, viewMinY, viewMaxX, viewMaxY)) continue;
      renderShapeToContext(ctx, sh, renderOpts);
    }

    // 3. Committed strokes

    if (this.isGestureActive && this.strokes.length >= 250) {
      this.rebuildOverviewIfNeeded();
      if (this.overviewBounds) {
        ctx.drawImage(
          this.overviewCanvas,
          this.overviewBounds.minX,
          this.overviewBounds.minY,
          this.overviewBounds.width,
          this.overviewBounds.height
        );
      }
    } else {
      for (const s of this.strokes) {
        const b = s.bbox || computeStrokeBBox(s.points, (s.width || 4) + 2);
        s.bbox = b;
        if (b.maxX < viewMinX || b.minX > viewMaxX || b.maxY < viewMinY || b.minY > viewMaxY) continue;
        renderStrokeToContext(ctx, s);
      }
    }

    // 4. Unified selection overlay (handles + connector handles)
    this.drawSelectionOverlay(ctx);

    ctx.restore();

    if (this.onFrameMetrics) {
      const now = performance.now();
      const dt = this.lastRenderFrameTime > 0 ? now - this.lastRenderFrameTime : 16.6;
      this.lastRenderFrameTime = now;
      this.onFrameMetrics({
        dtMs: dt,
        drawMs: now - t0,
        strokeCount: this.strokes.length,
        imageCount: this.images.length,
        zoom: this.viewport.zoom
      });
    }
  }

  drawSelectionOverlay(ctx) {
    if (this.selection.length === 0) return;
    const page = this.getPageModel();
    const inv = 1 / this.viewport.zoom;

    // Single non-elbow line/arrow -> 3 dedicated handles (start, end, mid)
    if (this.selection.length === 1 && this.selection[0].kind === "shape") {
      const sh = getItemObject(this.selection[0], page);
      if (sh && (sh.type === "line" || sh.type === "arrow") && !sh.isElbow) {
        const mid = getLineMidpoint(sh);
        const pts = [
          { x: sh.x, y: sh.y, bound: Boolean(sh.startBoundId) },
          { x: sh.x2, y: sh.y2, bound: Boolean(sh.endBoundId) },
          { x: mid.x, y: mid.y, mid: true }
        ];
        ctx.save();
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, (p.mid ? 5.5 : 5) * inv, 0, Math.PI * 2);
          ctx.fillStyle = p.bound ? "#16a34a" : (p.mid ? "#f59e0b" : "#ffffff");
          ctx.fill();
          ctx.strokeStyle = "#2563eb";
          ctx.lineWidth = 2 * inv;
          ctx.stroke();
        }
        ctx.restore();
        return;
      }
    }

    const box = computeSelectionBounds(this.selection, page);
    if (!box) return;
    const anyLocked = this.selection.some((r) => Boolean(getItemObject(r, page)?.locked));
    const padW = 6 * inv;

    ctx.save();
    ctx.strokeStyle = anyLocked ? "#f59e0b" : "#2563eb";
    ctx.lineWidth = 1.8 * inv;
    ctx.setLineDash([6 * inv, 4 * inv]);
    ctx.strokeRect(box.x - padW, box.y - padW, box.width + padW * 2, box.height + padW * 2);
    ctx.setLineDash([]);

    if (!anyLocked) {
      const hs = 9 * inv;
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#2563eb";
      for (const h of getSelectionHandles(box, padW)) {
        ctx.fillRect(h.x - hs * 0.5, h.y - hs * 0.5, hs, hs);
        ctx.strokeRect(h.x - hs * 0.5, h.y - hs * 0.5, hs, hs);
      }

      // 4 connector handles for single connectable object
      if (this.selection.length === 1) {
        const obj = getItemObject(this.selection[0], page);
        const connectable = this.selection[0].kind === "image" || (this.selection[0].kind === "shape" && isConnectableShape(obj));
        if (connectable) {
          ctx.fillStyle = "rgba(37, 99, 235, 0.85)";
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.5 * inv;
          for (const ch of getConnectorHandles(box, 18 * inv)) {
            ctx.beginPath();
            ctx.arc(ch.x, ch.y, 4.5 * inv, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }
    }
    ctx.restore();
  }

  appendStrokeToHistoryCanvas(stroke, precomputedOutline = null) {
    const ctx = this.historyCtx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
    ctx.scale(this.viewport.zoom, this.viewport.zoom);
    renderStrokeToContext(ctx, stroke, precomputedOutline ? { outline: precomputedOutline } : {});
    ctx.restore();
  }

  clearLive() {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
  }

  scheduleLiveRender() {
    if (this.liveRaf) return;
    this.liveRaf = requestAnimationFrame(() => {
      this.liveRaf = null;
      this.renderLiveFull();
    });
  }

  scheduleTempInkLoop() {
    if (this.tempInkRaf) return;
    const tick = () => {
      this.tempInkRaf = null;
      this.renderLiveFull();
      if (this.tempInk.hasActive()) {
        this.tempInkRaf = requestAnimationFrame(tick);
      }
    };
    this.tempInkRaf = requestAnimationFrame(tick);
  }

  renderLiveFull() {
    this.clearLive();
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    ctx.translate(this.viewport.offsetX, this.viewport.offsetY);
    ctx.scale(this.viewport.zoom, this.viewport.zoom);

    // Temporary ink fading items (G01 Section 4.4)
    const tempItems = this.tempInk.getRenderList();
    for (const it of tempItems) {
      ctx.save();
      ctx.globalAlpha = it.alpha;
      if (it.kind === "stroke") renderStrokeToContext(ctx, it.data);
      else renderShapeToContext(ctx, it.data);
      ctx.restore();
    }

    // Active pen/highlighter stroke OR hold-recognized shape preview
    if (this.recognizedShapePreview) {
      renderShapeToContext(ctx, this.recognizedShapePreview);
    } else if (this.activeStroke) {
      if (this.activeStroke.tool === "pen") {
        const outline = this.liveFreehand.buildOutline(this.activeStroke.width);
        renderStrokeToContext(ctx, this.activeStroke, { outline });
      } else {
        renderStrokeToContext(ctx, this.activeStroke);
      }
    }

    // Active drag-created shape preview
    if (this.activeShape) {
      renderShapeToContext(ctx, this.activeShape);
    }

    // Snap target preview ring
    if (this.snapPreview) {
      const inv = 1 / this.viewport.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.snapPreview.x, this.snapPreview.y, 7 * inv, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(22, 163, 74, 0.35)";
      ctx.fill();
      ctx.strokeStyle = "#16a34a";
      ctx.lineWidth = 2 * inv;
      ctx.stroke();
      ctx.restore();
    }

    // Marquee selection box
    if (this.marqueeRect) {
      const inv = 1 / this.viewport.zoom;
      ctx.save();
      ctx.fillStyle = "rgba(37, 99, 235, 0.10)";
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5 * inv;
      ctx.setLineDash([5 * inv, 3 * inv]);
      ctx.fillRect(this.marqueeRect.x, this.marqueeRect.y, this.marqueeRect.width, this.marqueeRect.height);
      ctx.strokeRect(this.marqueeRect.x, this.marqueeRect.y, this.marqueeRect.width, this.marqueeRect.height);
      ctx.restore();
    }

    ctx.restore();
    this.drawLaserTrail(this.ctx);
  }

  drawPaperPattern(ctx, tpl) {
    if (tpl.id === "blank") return;
    const step = 32 * this.viewport.zoom;
    if (step < 10) return;
    const startX = ((this.viewport.offsetX % step) + step) % step;
    const startY = ((this.viewport.offsetY % step) + step) % step;

    if (tpl.id === "dot" || tpl.id === "chalkboard") {
      ctx.fillStyle = tpl.line;
      for (let x = startX; x < this.cssWidth; x += step) {
        for (let y = startY; y < this.cssHeight; y += step) {
          ctx.fillRect(x, y, 1.5, 1.5);
        }
      }
      return;
    }
    ctx.save();
    ctx.strokeStyle = tpl.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (tpl.id === "grid") {
      for (let x = startX; x < this.cssWidth; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.cssHeight);
      }
    }
    for (let y = startY; y < this.cssHeight; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(this.cssWidth, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawLaserTrail(ctx) {
    if (this.laserPoints.length === 0) return;
    const now = performance.now();
    const ttl = 700;
    this.laserPoints = this.laserPoints.filter((p) => now - p.t < ttl);
    if (this.laserPoints.length === 0) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 1; i < this.laserPoints.length; i++) {
      const p0 = this.laserPoints[i - 1];
      const p1 = this.laserPoints[i];
      const alpha = Math.max(0, 1 - (now - p1.t) / ttl);
      ctx.strokeStyle = `rgba(239, 68, 68, ${(alpha * 0.85).toFixed(3)})`;
      ctx.lineWidth = 2 + 5 * alpha;
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }
    const tip = this.laserPoints[this.laserPoints.length - 1];
    const tipAlpha = Math.max(0, 1 - (now - tip.t) / ttl);
    ctx.fillStyle = `rgba(239, 68, 68, ${tipAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(tip.sx, tip.sy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (!this.laserRaf) {
      this.laserRaf = requestAnimationFrame(() => {
        this.laserRaf = null;
        this.renderLiveFull();
      });
    }
  }

  clearHoldTimer() {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }

  // ---------- Pointer & Interaction Events ----------

  bindEvents() {
    const getLocal = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { sx: e.clientX - r.left, sy: e.clientY - r.top };
    };

    // Double-click for in-place text / cell / node / badge / edge-weight / webcard editing or curve straightening
    this.canvas.addEventListener("dblclick", (e) => {
      const { sx, sy } = getLocal(e);
      const wp = this.screenToWorld(sx, sy);
      const tol = 10 / this.viewport.zoom;
      const hit = hitTestUnified(this.getPageModel(), wp.x, wp.y, tol, false);
      if (!hit || hit.kind !== "shape") return;
      const sh = hit.item;

      // Double-click near curved line apex straightens it (Section 6.2, radius ~18)
      if ((sh.type === "line" || sh.type === "arrow") && sh.control) {
        const mid = getLineMidpoint(sh);
        if (Math.hypot(wp.x - mid.x, wp.y - mid.y) <= 18 / this.viewport.zoom && !sh.boundText?.text) {
          sh.control = null;
          this.commitAll();
          this.renderHistory();
          this.updatePropBar();
          return;
        }
      }

      if (sh.type === "array") {
        const cell = hitTestArrayCell(sh, wp.x, wp.y);
        if (cell) this.openEditorForShape(sh, cell);
        return;
      }
      if (sh.type === "matrix") {
        const cell = hitTestMatrixCell(sh, wp.x, wp.y);
        if (cell) this.openEditorForShape(sh, cell);
        return;
      }
      this.openEditorForShape(sh);
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      this.onActiveSurface("whiteboard");
      if (this.inlineEditor.isOpen()) {
        this.inlineEditor.commitAndClose();
      }
      const { sx, sy } = getLocal(e);
      const worldPt = this.screenToWorld(sx, sy);
      const toolCfg = this.getToolConfig();

      // Right-click in graph-node mode starting on a node creates a bound directed arrow!
      if (e.button === 2 && toolCfg.tool === "graph-node") {
        const hit = hitTestUnified(this.getPageModel(), worldPt.x, worldPt.y, 10 / this.viewport.zoom, false);
        if (hit?.kind === "shape" && hit.item.type === "graph-node") {
          e.preventDefault();
          try { this.canvas.setPointerCapture(e.pointerId); } catch {}
          const arr = createLinePrimitive("arrow", worldPt.x, worldPt.y, worldPt.x, worldPt.y, toolCfg.color || "#2563eb", resolveGeometryStrokeWidth(toolCfg.width));
          arr.startBoundId = hit.item.id;
          this.activeShape = { ...arr, pointerId: e.pointerId, startX: worldPt.x, startY: worldPt.y, originTool: "connector" };
          this.renderLiveFull();
          return;
        }
      }

      // Middle / Right / Space+Left pan
      if (e.button === 1 || e.button === 2 || (this.spacePressed && e.button === 0)) {
        e.preventDefault();
        try { this.canvas.setPointerCapture(e.pointerId); } catch {}
        this.panState = {
          pointerId: e.pointerId,
          startSx: sx,
          startSy: sy,
          origX: this.viewport.offsetX,
          origY: this.viewport.offsetY
        };
        this.canvas.style.cursor = "grabbing";
        return;
      }

      if (e.button !== 0) return;

      // 1. Browse / Select tool (or Alt+Left-Click temporary selection in any non-select tool without switching tool)
      if (toolCfg.tool === "browse" || e.altKey) {
        if (e.altKey) e.preventDefault();
        const page = this.getPageModel();
        // Check selection handles / line handles / connector handles first
        const ctrl = hitTestSelectionControl(this.selection, page, worldPt.x, worldPt.y, this.viewport.zoom);
        if (ctrl) {
          try { this.canvas.setPointerCapture(e.pointerId); } catch {}
          if (ctrl.type === "connector") {
            const arr = createLinePrimitive("arrow", ctrl.x, ctrl.y, worldPt.x, worldPt.y, toolCfg.color || "#2563eb", resolveGeometryStrokeWidth(toolCfg.width));
            arr.startBoundId = ctrl.sourceId;
            this.activeShape = { ...arr, pointerId: e.pointerId, startX: ctrl.x, startY: ctrl.y, originTool: "connector" };
            this.renderLiveFull();
            return;
          }
          if (ctrl.type === "line-start" || ctrl.type === "line-end") {
            this.dragAction = {
              mode: ctrl.type,
              pointerId: e.pointerId,
              shape: ctrl.shape,
              origin: structuredClone(ctrl.shape)
            };
            return;
          }
          if (ctrl.type === "line-mid") {
            this.dragAction = {
              mode: "line-curve",
              pointerId: e.pointerId,
              shape: ctrl.shape,
              t: 0.5,
              origin: structuredClone(ctrl.shape)
            };
            return;
          }
          if (ctrl.type === "resize") {
            this.dragAction = {
              mode: "resize",
              pointerId: e.pointerId,
              handle: ctrl.handle,
              startWorld: worldPt,
              snapshot: captureSelectionSnapshot(this.selection, page)
            };
            return;
          }
        }

        // Hit-test unified items (tiered: unlocked first, locked fallback on single click)
        const hit = hitTestUnified(page, worldPt.x, worldPt.y, 10 / this.viewport.zoom, true);
        if (hit) {
          // Clicking Activate pill on a WebCard activates it immediately
          if (hit.kind === "shape" && hit.item.type === "web-card") {
            const c = hit.item;
            const hh = c.headerHeight || WEB_CARD_HEADER_H;
            if (worldPt.x >= c.x + c.width - 80 && worldPt.y >= c.y && worldPt.y <= c.y + hh) {
              this.webCardCtrl.activate(c);
              return;
            }
          }

          const alreadySelected = this.selection.some((r) => r.kind === hit.kind && r.id === hit.id);
          if (e.shiftKey) {
            if (alreadySelected) {
              this.setSelection(this.selection.filter((r) => !(r.kind === hit.kind && r.id === hit.id)));
            } else {
              this.setSelection([...this.selection, { kind: hit.kind, id: hit.id }]);
            }
            return;
          }
          if (!alreadySelected) {
            this.setSelection([{ kind: hit.kind, id: hit.id }]);
          }

          // If single unlocked non-elbow line clicked on its body (not endpoints), allow curve drag!
          if (
            this.selection.length === 1 &&
            hit.kind === "shape" &&
            !hit.item.locked &&
            (hit.item.type === "line" || hit.item.type === "arrow") &&
            !hit.item.isElbow &&
            (hit.item.startBoundId || hit.item.endBoundId)
          ) {
            try { this.canvas.setPointerCapture(e.pointerId); } catch {}
            this.dragAction = {
              mode: "line-curve",
              pointerId: e.pointerId,
              shape: hit.item,
              t: closestTOnLine(hit.item, worldPt.x, worldPt.y),
              origin: structuredClone(hit.item)
            };
            return;
          }

          // Start moving unlocked selection
          if (!hit.item.locked) {
            try { this.canvas.setPointerCapture(e.pointerId); } catch {}
            this.dragAction = {
              mode: "move",
              pointerId: e.pointerId,
              startWorld: worldPt,
              moved: false,
              snapshot: captureSelectionSnapshot(this.selection, page)
            };
          }
          return;
        }

        // Empty canvas click -> start marquee box selection
        if (!e.shiftKey) this.setSelection([]);
        try { this.canvas.setPointerCapture(e.pointerId); } catch {}
        this.dragAction = {
          mode: "marquee",
          pointerId: e.pointerId,
          startWorld: worldPt,
          additive: e.shiftKey
        };
        return;
      }

      // Clear selection when using drawing/creation tools
      if (this.selection.length > 0) this.setSelection([]);

      // 2. Point-placement tools: Text, GraphNode, StepBadge, WebCard
      if (toolCfg.tool === "text") {
        e.preventDefault();
        this.openTextEditorForNewText(worldPt.x, worldPt.y);
        return;
      }
      if (toolCfg.tool === "graph-node") {
        const node = createGraphNodePrimitive(worldPt.x, worldPt.y, String(this.nextNodeNumber++), toolCfg.color || "#2563eb", toolCfg.algoStrokeWidth ?? 2.5);
        this.shapes.push(node);
        this.onCommitShapes(structuredClone(this.shapes));
        this.renderHistory();
        return;
      }
      if (toolCfg.tool === "step-badge") {
        const badge = createStepBadgePrimitive(worldPt.x, worldPt.y, this.nextStepNumber++, toolCfg.color || "#dc2626");
        this.shapes.push(badge);
        this.onCommitShapes(structuredClone(this.shapes));
        this.renderHistory();
        return;
      }
      if (toolCfg.tool === "web-card") {
        const card = this.insertWebCard("", "互动课件");
        if (card) this.webCardCtrl.activate(card);
        return;
      }

      // 3. Drag-creation tools: Line, Arrow, Rect, Diamond, Ellipse, Array, Matrix
      if (SHAPE_DRAG_TOOLS.has(toolCfg.tool)) {
        try { this.canvas.setPointerCapture(e.pointerId); } catch {}
        const strokeW = toolCfg.shapeStrokeWidth ?? resolveGeometryStrokeWidth(toolCfg.width);
        let draft = null;
        if (toolCfg.tool === "line" || toolCfg.tool === "arrow") {
          draft = createLinePrimitive(toolCfg.tool, worldPt.x, worldPt.y, worldPt.x, worldPt.y, toolCfg.color || "#0f172a", strokeW);
          if (toolCfg.tool === "arrow") {
            const snap = findSnapTarget(this.shapes, this.images, worldPt.x, worldPt.y, { tolerance: 25 / this.viewport.zoom });
            if (snap) {
              draft.startBoundId = snap.target.id;
              draft.x = snap.anchor.x;
              draft.y = snap.anchor.y;
              this.snapPreview = snap.anchor;
            }
          }
        } else if (toolCfg.tool === "rect") {
          draft = createRectPrimitive(worldPt.x, worldPt.y, 0, 0, toolCfg.color || "#0f172a", strokeW, Boolean(toolCfg.fillHatch));
        } else if (toolCfg.tool === "diamond") {
          draft = createDiamondPrimitive(worldPt.x, worldPt.y, 0, 0, toolCfg.color || "#0f172a", strokeW, Boolean(toolCfg.fillHatch));
        } else if (toolCfg.tool === "ellipse") {
          draft = createEllipsePrimitive(worldPt.x, worldPt.y, 0, 0, toolCfg.color || "#0f172a", strokeW, Boolean(toolCfg.fillHatch));
        } else if (toolCfg.tool === "array") {
          draft = createArrayFromDrag(worldPt.x, worldPt.y, worldPt.x, worldPt.y, toolCfg.color || "#1e293b", 1.5);
        } else if (toolCfg.tool === "matrix") {
          draft = createMatrixFromDrag(worldPt.x, worldPt.y, worldPt.x, worldPt.y, toolCfg.color || "#1e293b", 1.5);
        }
        this.activeShape = {
          ...draft,
          pointerId: e.pointerId,
          startX: worldPt.x,
          startY: worldPt.y,
          startSx: sx,
          startSy: sy,
          originTool: toolCfg.tool
        };
        this.renderLiveFull();
        return;
      }

      // 4. Pen / Highlighter / Eraser / Laser
      const started = this.guard.begin(e);
      if (!started) return;
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}

      if (toolCfg.tool === "laser") {
        this.laserPoints.push({ sx, sy, t: performance.now() });
        this.renderLiveFull();
        return;
      }

      if (toolCfg.tool === "eraser") {
        this.eraserPrev = worldPt;
        this.eraserDirty = false;
        this.eraseWorldSegment(worldPt.x, worldPt.y, worldPt.x, worldPt.y, toolCfg.eraserRadius / this.viewport.zoom);
        return;
      }

      const pressure = this.guard.resolvePressure(e.pressure, started.pointerType, false);
      const firstPt = { x: worldPt.x, y: worldPt.y, pressure };
      this.activeStroke = {
        id: `wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: toolCfg.tool,
        color: toolCfg.color,
        width: toolCfg.width,
        alpha: toolCfg.tool === "highlighter" ? 0.36 : 1,
        points: [firstPt],
        locked: false,
        isTempInk: Boolean(toolCfg.tempInk || (toolCfg.tool === "pen" && e.ctrlKey))
      };
      this.recognizedShapePreview = null;
      this.holdAnchor = { x: worldPt.x, y: worldPt.y, t: performance.now() };
      this.clearHoldTimer();
      if (toolCfg.tool === "pen") {
        this.liveFreehand = new LiveFreehandStroke();
        this.liveFreehand.pushSample(firstPt);
      }
      this.renderLiveFull();
    });

    this.canvas.addEventListener("pointermove", (e) => {
      const { sx, sy } = getLocal(e);

      if (this.panState && e.pointerId === this.panState.pointerId) {
        this.viewport.offsetX = this.panState.origX + (sx - this.panState.startSx);
        this.viewport.offsetY = this.panState.origY + (sy - this.panState.startSy);
        this.markGesture();
        this.onViewportChange({ ...this.viewport });
        this.renderHistory();
        this.updatePropBar();
        if (this.webCardCtrl.isActive()) this.webCardCtrl.syncBounds();
        return;
      }

      const worldPt = this.screenToWorld(sx, sy);

      // Selection drag actions (move, resize, marquee, line-start/end/curve)
      if (this.dragAction && e.pointerId === this.dragAction.pointerId) {
        const da = this.dragAction;
        const page = this.getPageModel();
        if (da.mode === "move") {
          const dx = worldPt.x - da.startWorld.x;
          const dy = worldPt.y - da.startWorld.y;
          if (Math.hypot(dx, dy) > 1) da.moved = true;
          applySelectionMove(this.selection, page, da.snapshot, dx, dy);
          this.overviewDirty = true;
          this.renderHistory();
          this.updatePropBar();
          return;
        }
        if (da.mode === "resize") {
          const dx = worldPt.x - da.startWorld.x;
          const dy = worldPt.y - da.startWorld.y;
          applySelectionResize(this.selection, page, da.snapshot, da.handle, dx, dy, e.shiftKey);
          this.overviewDirty = true;
          this.renderHistory();
          this.updatePropBar();
          return;
        }
        if (da.mode === "marquee") {
          const x = Math.min(da.startWorld.x, worldPt.x);
          const y = Math.min(da.startWorld.y, worldPt.y);
          const w = Math.abs(worldPt.x - da.startWorld.x);
          const h = Math.abs(worldPt.y - da.startWorld.y);
          if (w > 6 / this.viewport.zoom || h > 6 / this.viewport.zoom) {
            this.marqueeRect = { x, y, width: w, height: h };
            this.scheduleLiveRender();
          }
          return;
        }
        if (da.mode === "line-start" || da.mode === "line-end") {
          const sh = da.shape;
          const isStart = da.mode === "line-start";
          const otherX = isStart ? sh.x2 : sh.x;
          const otherY = isStart ? sh.y2 : sh.y;
          const snap = findSnapTarget(this.shapes, this.images, worldPt.x, worldPt.y, {
            excludeId: sh.id,
            tolerance: 22 / this.viewport.zoom,
            otherX,
            otherY
          });
          if (snap) {
            if (isStart) { sh.startBoundId = snap.target.id; sh.x = snap.anchor.x; sh.y = snap.anchor.y; }
            else { sh.endBoundId = snap.target.id; sh.x2 = snap.anchor.x; sh.y2 = snap.anchor.y; }
            this.snapPreview = snap.anchor;
          } else {
            if (isStart) { sh.startBoundId = null; sh.x = worldPt.x; sh.y = worldPt.y; }
            else { sh.endBoundId = null; sh.x2 = worldPt.x; sh.y2 = worldPt.y; }
            this.snapPreview = null;
          }
          updateConnectedLines(this.shapes, this.images);
          this.renderHistory();
          this.scheduleLiveRender();
          return;
        }
        if (da.mode === "line-curve") {
          const sh = da.shape;
          const c = solveControlFromDrag({ x: sh.x, y: sh.y }, { x: sh.x2, y: sh.y2 }, worldPt, da.t);
          sh.control = c;
          this.renderHistory();
          return;
        }
      }

      // Active drag-created shape update
      if (this.activeShape && e.pointerId === this.activeShape.pointerId) {
        const sh = this.activeShape;
        const tool = sh.originTool;
        if (tool === "line" || tool === "arrow" || tool === "connector") {
          let tx = worldPt.x;
          let ty = worldPt.y;
          if (e.shiftKey) {
            const dx = tx - sh.x;
            const dy = ty - sh.y;
            const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            const len = Math.hypot(dx, dy);
            tx = sh.x + Math.cos(angle) * len;
            ty = sh.y + Math.sin(angle) * len;
          }
          if (tool === "arrow" || tool === "connector") {
            const snap = findSnapTarget(this.shapes, this.images, tx, ty, {
              excludeId: sh.startBoundId || null,
              tolerance: (tool === "connector" ? 28 : 25) / this.viewport.zoom,
              otherX: sh.x,
              otherY: sh.y
            });
            if (snap) {
              sh.endBoundId = snap.target.id;
              sh.x2 = snap.anchor.x;
              sh.y2 = snap.anchor.y;
              this.snapPreview = snap.anchor;
            } else {
              sh.endBoundId = null;
              sh.x2 = tx;
              sh.y2 = ty;
              this.snapPreview = null;
            }
          } else {
            sh.x2 = tx;
            sh.y2 = ty;
          }
          // Update start anchor if bound
          if (sh.startBoundId) {
            const startObj = this.shapes.find((s) => s.id === sh.startBoundId) || this.images.find((i) => i.id === sh.startBoundId);
            if (startObj) {
              const a = findSnapTarget([startObj], [], sh.x2, sh.y2, { tolerance: 9999, otherX: sh.x2, otherY: sh.y2 });
              if (a) { sh.x = a.anchor.x; sh.y = a.anchor.y; }
            }
          }
        } else if (tool === "array") {
          const next = createArrayFromDrag(sh.startX, sh.startY, worldPt.x, worldPt.y, sh.color, sh.strokeWidth);
          Object.assign(sh, next, { id: sh.id, pointerId: sh.pointerId, startX: sh.startX, startY: sh.startY, originTool: "array" });
        } else if (tool === "matrix") {
          const next = createMatrixFromDrag(sh.startX, sh.startY, worldPt.x, worldPt.y, sh.color, sh.strokeWidth);
          Object.assign(sh, next, { id: sh.id, pointerId: sh.pointerId, startX: sh.startX, startY: sh.startY, originTool: "matrix" });
        } else {
          let dx = worldPt.x - sh.startX;
          let dy = worldPt.y - sh.startY;
          if (e.shiftKey) {
            const side = Math.max(Math.abs(dx), Math.abs(dy));
            dx = Math.sign(dx || 1) * side;
            dy = Math.sign(dy || 1) * side;
          }
          sh.x = dx >= 0 ? sh.startX : sh.startX + dx;
          sh.y = dy >= 0 ? sh.startY : sh.startY + dy;
          sh.width = Math.abs(dx);
          sh.height = Math.abs(dy);
        }
        this.scheduleLiveRender();
        return;
      }

      const accepted = this.guard.acceptMove(e);
      if (!accepted) return;

      const toolCfg = this.getToolConfig();
      if (toolCfg.tool === "laser") {
        this.laserPoints.push({ sx, sy, t: performance.now() });
        this.renderLiveFull();
        return;
      }

      if (toolCfg.tool === "eraser" && this.eraserPrev) {
        this.eraseWorldSegment(this.eraserPrev.x, this.eraserPrev.y, worldPt.x, worldPt.y, toolCfg.eraserRadius / this.viewport.zoom);
        this.eraserPrev = worldPt;
        return;
      }

      if (!this.activeStroke) return;
      const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
      const list = coalesced.length > 0 ? coalesced : [e];
      const isPen = this.activeStroke.tool === "pen";
      for (const ce of list) {
        const lp = getLocal(ce);
        const wp = this.screenToWorld(lp.sx, lp.sy);
        const p = this.guard.resolvePressure(ce.pressure, accepted.pointerType, false);
        this.guard.lastValidPressure = p;
        const pt = { x: wp.x, y: wp.y, pressure: p };
        this.activeStroke.points.push(pt);
        if (isPen) this.liveFreehand.pushSample(pt);
      }

      // Optional Hold-to-Shape Recognition (G01 Section 4.3)
      if (isPen && toolCfg.smartShape && this.holdAnchor) {
        const moved = Math.hypot(worldPt.x - this.holdAnchor.x, worldPt.y - this.holdAnchor.y);
        if (moved > 6) {
          this.holdAnchor = { x: worldPt.x, y: worldPt.y, t: performance.now() };
          this.recognizedShapePreview = null;
          this.clearHoldTimer();
          if (this.activeStroke.points.length >= 3) {
            this.holdTimer = setTimeout(() => {
              if (!this.activeStroke) return;
              const rec = recognizeInkShape(this.activeStroke.points, {
                color: this.activeStroke.color,
                strokeWidth: resolveGeometryStrokeWidth(this.activeStroke.width),
                fillHatch: Boolean(toolCfg.fillHatch)
              });
              if (rec) {
                this.recognizedShapePreview = rec;
                this.renderLiveFull();
              }
            }, 300);
          }
        }
      }

      this.scheduleLiveRender();
    });

    const handleEnd = (e, isCancel) => {
      if (this.panState && e.pointerId === this.panState.pointerId) {
        this.panState = null;
        this.canvas.style.cursor = this.spacePressed ? "grab" : "crosshair";
        return;
      }

      if (this.dragAction && e.pointerId === this.dragAction.pointerId) {
        const da = this.dragAction;
        this.dragAction = null;
        this.snapPreview = null;
        if (isCancel) {
          // Restore origin on pointercancel (R13)
          if (da.snapshot) {
            for (const [key, orig] of da.snapshot.origins.entries()) {
              const [kind, id] = key.split(":");
              const obj = getItemObject({ kind, id }, this.getPageModel());
              if (obj) Object.assign(obj, structuredClone(orig));
            }
          } else if (da.shape && da.origin) {
            Object.assign(da.shape, structuredClone(da.origin));
          }
          this.marqueeRect = null;
          this.renderHistory();
          this.clearLive();
          return;
        }
        if (da.mode === "marquee") {
          if (this.marqueeRect) {
            const hits = selectByMarquee(this.getPageModel(), this.marqueeRect);
            this.marqueeRect = null;
            if (da.additive) {
              const seen = new Set(this.selection.map((r) => `${r.kind}:${r.id}`));
              const merged = [...this.selection];
              for (const h of hits) {
                if (!seen.has(`${h.kind}:${h.id}`)) merged.push(h);
              }
              this.setSelection(merged);
            } else {
              this.setSelection(hits);
            }
          }
          this.clearLive();
          return;
        }
        if (da.mode === "line-curve" && da.shape.control) {
          // Snap back to straight if apex is within 5 world units of chord (Section 6.2)
          const mid = getLineMidpoint(da.shape);
          const dist = Math.sqrt(pointToSegmentDistSq(mid.x, mid.y, da.shape.x, da.shape.y, da.shape.x2, da.shape.y2).distSq);
          if (dist <= 5) da.shape.control = null;
        }
        if (da.mode !== "move" || da.moved) {
          this.commitAll();
        }
        this.renderHistory();
        this.clearLive();
        this.updatePropBar();
        return;
      }

      if (this.activeShape && e.pointerId === this.activeShape.pointerId) {
        const sh = this.activeShape;
        this.activeShape = null;
        this.snapPreview = null;
        if (isCancel) {
          this.clearLive();
          return;
        }
        const tool = sh.originTool;
        delete sh.pointerId;
        delete sh.startX;
        delete sh.startY;
        delete sh.startSx;
        delete sh.startSy;
        delete sh.originTool;

        // Check real raw geometry length (NOT padded bounds! Fixes R02 zero-length bug)
        let valid = true;
        if (tool === "line" || tool === "arrow" || tool === "connector") {
          valid = Math.hypot(sh.x2 - sh.x, sh.y2 - sh.y) >= 5 / this.viewport.zoom;
        } else if (tool === "rect" || tool === "diamond" || tool === "ellipse") {
          valid = Math.max(sh.width, sh.height) >= 5 / this.viewport.zoom;
        }
        // Array & Matrix allow single-click creation (1 cell / 4x5 default)

        if (valid) {
          const toolCfg = this.getToolConfig();
          if (toolCfg.tempInk && tool !== "array" && tool !== "matrix") {
            this.tempInk.add("shape", sh);
            this.scheduleTempInkLoop();
          } else {
            this.shapes.push(sh);
            updateConnectedLines(this.shapes, this.images);
            this.setSelection([{ kind: "shape", id: sh.id }]);
            this.onCommitShapes(structuredClone(this.shapes));
            this.renderHistory();
          }
        }
        this.clearLive();
        return;
      }

      const ended = this.guard.end(e, isCancel);
      if (!ended.matched) return;

      if (this.eraserPrev) {
        this.eraserPrev = null;
        if (this.eraserDirty) {
          this.eraserDirty = false;
          this.overviewDirty = true;
          this.onCommitStrokes(structuredClone(this.strokes));
        }
        return;
      }

      if (this.activeStroke) {
        this.clearHoldTimer();
        if (this.liveRaf) {
          cancelAnimationFrame(this.liveRaf);
          this.liveRaf = null;
        }
        const stroke = this.activeStroke;
        const recShape = this.recognizedShapePreview;
        const finalOutline = stroke.tool === "pen" && !recShape ? this.liveFreehand.buildOutline(stroke.width) : null;
        this.activeStroke = null;
        this.recognizedShapePreview = null;
        this.holdAnchor = null;

        const toolCfg = this.getToolConfig();
        const useTempInk = Boolean(toolCfg.tempInk || stroke.isTempInk || (stroke.tool === "pen" && e.ctrlKey));
        delete stroke.isTempInk;
        if (recShape) {
          if (useTempInk) {
            this.tempInk.add("shape", recShape);
            this.scheduleTempInkLoop();
          } else {
            this.shapes.push(recShape);
            this.setSelection([{ kind: "shape", id: recShape.id }]);
            this.onCommitShapes(structuredClone(this.shapes));
            this.renderHistory();
          }
        } else {
          stroke.bbox = computeStrokeBBox(stroke.points, (stroke.width || 4) + 2);
          if (useTempInk) {
            this.tempInk.add("stroke", stroke);
            this.scheduleTempInkLoop();
          } else {
            this.strokes.push(stroke);
            this.overviewDirty = true;
            this.appendStrokeToHistoryCanvas(stroke, finalOutline);
            this.onCommitStrokes(structuredClone(this.strokes));
          }
        }
        this.clearLive();
      }
    };

    this.canvas.addEventListener("pointerup", (e) => handleEnd(e, false));
    this.canvas.addEventListener("pointercancel", (e) => handleEnd(e, true));
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const { sx, sy } = getLocal(e);
      if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        this.setZoom(this.viewport.zoom * factor, sx, sy);
      }
    }, { passive: false });
  }

  eraseWorldSegment(x1, y1, x2, y2, radius) {
    // Only erase UNLOCKED strokes (protects locked background & locked annotations!)
    const unlockedStrokes = this.strokes.filter((s) => !s.locked);
    const hitIds = hitTestStrokesBySegment(unlockedStrokes, x1, y1, x2, y2, radius);
    if (hitIds.length === 0) return;
    const hitSet = new Set(hitIds);
    this.strokes = this.strokes.filter((s) => !hitSet.has(s.id));
    this.eraserDirty = true;
    this.overviewDirty = true;
    this.renderHistory();
  }

  destroy() {
    this.clearHoldTimer();
    if (this.liveRaf) cancelAnimationFrame(this.liveRaf);
    if (this.laserRaf) cancelAnimationFrame(this.laserRaf);
    if (this.tempInkRaf) cancelAnimationFrame(this.tempInkRaf);
    clearTimeout(this.gestureIdleTimer);
    this.inlineEditor.destroy();
    this.webCardCtrl.destroy();
    this.ro.disconnect();
    for (const bmp of this.bitmapCache.values()) {
      try { bmp.close?.(); } catch {}
    }
    this.bitmapCache.clear();
    this.propBar.remove();
    this.historyCanvas.remove();
    this.canvas.remove();
  }
}
