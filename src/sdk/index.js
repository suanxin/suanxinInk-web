// SPDX-License-Identifier: Apache-2.0

import { SegmentedAnnotationLayer } from "../p3/band-layer.js";
import { createSpaUrlWatcher } from "../p3/url-router.js";
import { PointerStrokeGuard } from "./input-guard.js";
import { SdkDocumentStore, createSdkIndexedDbStorage, createSdkMemoryStorage } from "./storage.js";
import { InfiniteWhiteboard } from "./whiteboard.js";
import { CATEGORY_WIDTH_PRESETS, HL_COLORS, PEN_COLORS, ShadowToolbar } from "./toolbar.js";
import {
  createDiamondPrimitive,
  createEllipsePrimitive,
  createLinePrimitive,
  createRectPrimitive,
  resolveGeometryStrokeWidth
} from "./shapes.js";
import { getItemObject } from "./selection.js";
import {
  exportStorageToBackupJson,
  exportWhiteboardPageToPngBlob,
  importBackupJsonToStorage,
  triggerFileDownload
} from "./backup.js";
import { ObsPerfHud } from "./perf-hud.js";
import { ClassroomTimer } from "./timer.js";
import { recognizeInkShape } from "./ink-recognizer.js";

const WEB_SHAPE_TOOLS = new Set(["line", "arrow", "rect", "diamond", "ellipse"]);
const ALGO_WIDTH_TOOLS = new Set(["array", "matrix", "graph-node", "step-badge"]);

export function getToolWidthCategory(tool) {
  if (WEB_SHAPE_TOOLS.has(tool)) return "shape";
  if (ALGO_WIDTH_TOOLS.has(tool)) return "algo";
  return "pen";
}

export function getActiveCategoryWidth(state) {
  const cat = getToolWidthCategory(state?.tool);
  if (cat === "shape") return state?.shapeWidth ?? 2.6;
  if (cat === "algo") return state?.algoWidth ?? 2.0;
  return state?.penWidth ?? 4;
}

export function setActiveCategoryWidth(state, nextWidth) {
  const clamped = Math.round(Math.max(1.2, Math.min(24, Number(nextWidth) || 4)) * 10) / 10;
  const cat = getToolWidthCategory(state?.tool);
  if (cat === "shape") state.shapeWidth = clamped;
  else if (cat === "algo") state.algoWidth = clamped;
  else state.penWidth = clamped;
  return { category: cat, width: clamped };
}

/**
 * Single-entry, framework-agnostic Web SDK for suanxin.xyz.
 * Usage:
 *   const ink = mountSuanxinInk({ contentRoot: document.getElementById("app-main") });
 */
export function isWebLayerInteractive(state) {
  return Boolean(state && state.webAnnotationEnabled !== false && state.tool !== "browse");
}

export function mountSuanxinInk(options = {}) {
  const contentRoot = options.contentRoot;
  if (!contentRoot || !(contentRoot instanceof HTMLElement)) {
    throw new Error("mountSuanxinInk requires a valid HTMLElement as options.contentRoot");
  }

  const lockedReadingWidth = options.lockedReadingWidth ?? 800;
  const bandHeight = options.bandHeight ?? 1024;
  const storage = options.storage || (typeof indexedDB !== "undefined"
    ? createSdkIndexedDbStorage(options.dbName || "suanxin_ink_sdk_v1")
    : createSdkMemoryStorage());

  const state = {
    mode: options.initialMode || options.defaultMode || "split", // "web" | "split" | "whiteboard"
    splitRatio: options.defaultSplitRatio ?? 0.52,
    swapped: false,
    webAnnotationEnabled: options.webAnnotationEnabled ?? true,
    tool: options.initialTool || "pen",
    penColor: "#FF4D4F",
    hlColor: "#fde047",
    penWidth: 4,
    shapeWidth: 2.6,
    algoWidth: 2.0,
    hlWidth: 22,
    eraserRadius: 14,
    fillHatch: false,
    smartShape: true,
    tempInk: false,
    lastActiveSurface: "web", // "web" | "whiteboard"
    zoom: 1,
    hudVisible: false,
    timerVisible: false
  };

  // --- 1. Inject minimal scoped layout styles for the Flex split shell ---
  const styleTag = document.createElement("style");
  styleTag.dataset.suanxinInkStyle = "true";
  styleTag.textContent = `
    .sx-ink-shell {
      display: flex; width: 100%; height: 100vh; overflow: hidden;
      position: fixed; inset: 0; z-index: 1000; background: #f3f4f6;
    }
    .sx-ink-web-pane {
      overflow: auto; background: #ffffff; min-width: 0; position: relative;
    }
    .sx-ink-web-stage {
      position: relative; margin: 0 auto; min-height: 100%;
    }
    .sx-ink-web-input {
      position: absolute; inset: 0; z-index: 25; touch-action: none; cursor: crosshair;
    }
    .sx-ink-web-laser {
      position: fixed; inset: 0; pointer-events: none; z-index: 2147482000;
    }
    .sx-ink-divider {
      width: 7px; background: #cbd5e1; cursor: col-resize; flex-shrink: 0;
      transition: background 0.12s;
    }
    .sx-ink-divider:hover { background: #2563eb; }
    .sx-ink-board-pane {
      position: relative; min-width: 0; overflow: hidden; background: #f7f4ec;
    }
  `;
  document.head.appendChild(styleTag);

  // --- 2. Wrap contentRoot into Flex split shell (preserves DOM identity & listeners) ---
  const originalParent = contentRoot.parentNode;
  const originalNextSibling = contentRoot.nextSibling;

  const shellEl = document.createElement("div");
  shellEl.className = "sx-ink-shell";

  const webPaneEl = document.createElement("div");
  webPaneEl.className = "sx-ink-web-pane";

  const webStageEl = document.createElement("div");
  webStageEl.className = "sx-ink-web-stage";
  webStageEl.appendChild(contentRoot);
  webPaneEl.appendChild(webStageEl);

  const dividerEl = document.createElement("div");
  dividerEl.className = "sx-ink-divider";
  dividerEl.title = "左右拖拽调整分屏比例";

  const boardPaneEl = document.createElement("div");
  boardPaneEl.className = "sx-ink-board-pane";

  shellEl.appendChild(webPaneEl);
  shellEl.appendChild(dividerEl);
  shellEl.appendChild(boardPaneEl);
  document.body.appendChild(shellEl);
  window.dispatchEvent(new CustomEvent("suanxin-ink:mount", { detail: { webStageEl, webPaneEl } }));

  if (lockedReadingWidth > 0) {
    webStageEl.style.width = `${lockedReadingWidth}px`;
    webStageEl.style.minWidth = `${lockedReadingWidth}px`;
    webStageEl.style.maxWidth = `${lockedReadingWidth}px`;
  }

  // --- 3. Webpage Segmented Transparent Annotation Layer + Hardened GAOMON M6 Input Guard ---
  const webInputEl = document.createElement("div");
  webInputEl.className = "sx-ink-web-input";
  webStageEl.appendChild(webInputEl);

  const webLayer = new SegmentedAnnotationLayer({
    contentEl: webStageEl,
    scrollEl: webPaneEl,
    bandHeight,
    showBandGuides: false,
    blendMode: options.highlighterBlendMode || "multiply"
  });

  // Viewport-space laser canvas for webpage annotations
  const webLaserCanvas = document.createElement("canvas");
  webLaserCanvas.className = "sx-ink-web-laser";
  document.body.appendChild(webLaserCanvas);
  const webLaserCtx = webLaserCanvas.getContext("2d");
  let webLaserPoints = [];
  let webLaserRaf = null;

  function resizeWebLaser() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    webLaserCanvas.width = Math.round(window.innerWidth * dpr);
    webLaserCanvas.height = Math.round(window.innerHeight * dpr);
    webLaserCanvas.style.width = `${window.innerWidth}px`;
    webLaserCanvas.style.height = `${window.innerHeight}px`;
  }
  resizeWebLaser();
  window.addEventListener("resize", resizeWebLaser);

  function renderWebLaser() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    webLaserCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    webLaserCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    const now = performance.now();
    const ttl = 850;
    webLaserPoints = webLaserPoints.filter((p) => now - p.t < ttl);
    if (webLaserPoints.length === 0) return;

    webLaserCtx.save();
    webLaserCtx.lineCap = "round";
    for (let i = 1; i < webLaserPoints.length; i++) {
      const p0 = webLaserPoints[i - 1];
      const p1 = webLaserPoints[i];
      const alpha = Math.max(0, 1 - (now - p1.t) / ttl);
      webLaserCtx.strokeStyle = `rgba(239, 68, 68, ${(alpha * 0.85).toFixed(3)})`;
      webLaserCtx.lineWidth = 2 + 5 * alpha;
      webLaserCtx.beginPath();
      webLaserCtx.moveTo(p0.x, p0.y);
      webLaserCtx.lineTo(p1.x, p1.y);
      webLaserCtx.stroke();
    }
    const tip = webLaserPoints[webLaserPoints.length - 1];
    webLaserCtx.fillStyle = "rgba(239, 68, 68, 0.9)";
    webLaserCtx.beginPath();
    webLaserCtx.arc(tip.x, tip.y, 6, 0, Math.PI * 2);
    webLaserCtx.fill();
    webLaserCtx.restore();

    if (!webLaserRaf) {
      webLaserRaf = requestAnimationFrame(() => {
        webLaserRaf = null;
        renderWebLaser();
      });
    }
  }

  // --- 4. Document Store (URL-keyed IndexedDB + Dual Undo/Redo + Multi-page + Whiteboard Lock) ---
  const store = new SdkDocumentStore({
    storage,
    initialUrl: window.location.href,
    normalizeOptions: options.normalizeUrlOptions
  });

  function getToolConfig() {
    return {
      tool: state.tool,
      color: state.tool === "highlighter" ? state.hlColor : state.penColor,
      width: state.tool === "highlighter" ? state.hlWidth : getActiveCategoryWidth(state),
      shapeStrokeWidth: state.shapeWidth,
      algoStrokeWidth: state.algoWidth,
      eraserRadius: state.eraserRadius,
      fillHatch: state.fillHatch,
      smartShape: state.smartShape,
      tempInk: state.tempInk,
      rough: true
    };
  }

  // --- 5. Infinite Whiteboard Instance ---
  const whiteboard = new InfiniteWhiteboard({
    containerEl: boardPaneEl,
    getToolConfig,
    loadImageBlob: (blobId) => storage.getBlob(blobId),
    onActiveSurface: (surface) => {
      state.lastActiveSurface = surface;
      syncToolbar();
    },
    onViewportChange: (vp) => {
      state.zoom = vp.zoom;
      const page = store.getActiveBoardPage();
      page.viewport = { ...vp };
      syncToolbar();
    },
    onCommitPage: (nextPage) => {
      store.commitBoardChange((page) => {
        page.strokes = nextPage.strokes;
        page.shapes = nextPage.shapes;
        page.images = nextPage.images;
      });
      store.persist();
      syncToolbar();
    },
    onCommitStrokes: (nextStrokes) => {
      store.commitBoardChange((page) => {
        page.strokes = nextStrokes;
      });
      store.persist();
      syncToolbar();
    },
    onCommitImages: (nextImages) => {
      store.commitBoardChange((page) => {
        page.images = nextImages;
      });
      store.persist();
      syncToolbar();
    },
    onCommitShapes: (nextShapes) => {
      store.commitBoardChange((page) => {
        page.shapes = nextShapes;
      });
      store.persist();
      syncToolbar();
    }
  });

  // --- 6. Webpage Input Handlers (Hardened GAOMON M6 Guard + Cross-Band Geometry + Right-Click Scroll) ---
  const webGuard = new PointerStrokeGuard();
  let webActiveStroke = null;
  let webActiveShape = null;
  let webHoldAnchor = null;
  let webHoldTimer = null;
  let webRecognizedShape = null;
  let webEraserPrev = null;
  let webEraserChanged = false;
  let webPanState = null;

  function clearWebHoldTimer() {
    if (webHoldTimer) {
      clearTimeout(webHoldTimer);
      webHoldTimer = null;
    }
  }

  function toWebPoint(e, pressure) {
    const rect = webStageEl.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure
    };
  }

  webInputEl.addEventListener("pointerdown", (e) => {
    if (!isWebLayerInteractive(state)) return;
    state.lastActiveSurface = "web";

    // GAOMON M6 right-click side button (button === 2) drags to scroll the webpage effortlessly
    if (e.button === 2 || e.button === 1) {
      e.preventDefault();
      try { webInputEl.setPointerCapture(e.pointerId); } catch {}
      webPanState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origScrollLeft: webPaneEl.scrollLeft,
        origScrollTop: webPaneEl.scrollTop
      };
      webInputEl.style.cursor = "grabbing";
      return;
    }

    const started = webGuard.begin(e);
    if (!started) return;
    try { webInputEl.setPointerCapture(e.pointerId); } catch {}

    if (state.tool === "laser") {
      webLaserPoints.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      renderWebLaser();
      return;
    }

    const pt = toWebPoint(e, started.pressure);
    if (state.tool === "eraser") {
      webEraserPrev = pt;
      webEraserChanged = false;
      const hit = webLayer.eraseBySegment(pt.x, pt.y, pt.x, pt.y, state.eraserRadius);
      if (hit.length > 0) webEraserChanged = true;
      return;
    }

    const cfg = getToolConfig();

    // Webpage cross-band geometry (Batch D / R12)
    if (WEB_SHAPE_TOOLS.has(cfg.tool)) {
      let sh = null;
      const geomW = cfg.shapeStrokeWidth ?? resolveGeometryStrokeWidth(cfg.width);
      if (cfg.tool === "line" || cfg.tool === "arrow") {
        sh = createLinePrimitive(cfg.tool, pt.x, pt.y, pt.x, pt.y, cfg.color, geomW);
      } else if (cfg.tool === "rect") {
        sh = createRectPrimitive(pt.x, pt.y, 0, 0, cfg.color, geomW, cfg.fillHatch);
      } else if (cfg.tool === "diamond") {
        sh = createDiamondPrimitive(pt.x, pt.y, 0, 0, cfg.color, geomW, cfg.fillHatch);
      } else if (cfg.tool === "ellipse") {
        sh = createEllipsePrimitive(pt.x, pt.y, 0, 0, cfg.color, geomW, cfg.fillHatch);
      }
      if (sh) {
        sh.startX = pt.x;
        sh.startY = pt.y;
        sh.originTool = cfg.tool;
        webActiveShape = sh;
        webLayer.updateLiveShape(webActiveShape);
      }
      return;
    }

    webActiveStroke = {
      id: `web_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: cfg.tool === "highlighter" ? "highlighter" : "pen",
      color: cfg.color,
      width: cfg.width,
      alpha: cfg.tool === "highlighter" ? 0.36 : 1,
      points: [pt],
      isTempInk: Boolean(cfg.tempInk || (cfg.tool === "pen" && e.ctrlKey))
    };
    webRecognizedShape = null;
    webHoldAnchor = { x: pt.x, y: pt.y, t: performance.now() };
    clearWebHoldTimer();
    webLayer.beginLiveStroke(webActiveStroke);
  });

  webInputEl.addEventListener("pointermove", (e) => {
    if (webPanState && e.pointerId === webPanState.pointerId) {
      webPaneEl.scrollLeft = webPanState.origScrollLeft - (e.clientX - webPanState.startX);
      webPaneEl.scrollTop = webPanState.origScrollTop - (e.clientY - webPanState.startY);
      return;
    }

    const accepted = webGuard.acceptMove(e);
    if (!accepted) return;

    if (state.tool === "laser") {
      webLaserPoints.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      renderWebLaser();
      return;
    }

    if (state.tool === "eraser" && webEraserPrev) {
      const pt = toWebPoint(e, accepted.pressure);
      const hit = webLayer.eraseBySegment(webEraserPrev.x, webEraserPrev.y, pt.x, pt.y, state.eraserRadius);
      if (hit.length > 0) webEraserChanged = true;
      webEraserPrev = pt;
      return;
    }

    if (webActiveShape) {
      const pt = toWebPoint(e, accepted.pressure);
      const sx = webActiveShape.startX;
      const sy = webActiveShape.startY;
      let dx = pt.x - sx;
      let dy = pt.y - sy;
      if (webActiveShape.originTool === "line" || webActiveShape.originTool === "arrow") {
        if (e.shiftKey) {
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const dist = Math.hypot(dx, dy);
          dx = Math.cos(ang) * dist;
          dy = Math.sin(ang) * dist;
        }
        webActiveShape.x2 = sx + dx;
        webActiveShape.y2 = sy + dy;
      } else {
        if (e.shiftKey) {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          dx = Math.sign(dx || 1) * side;
          dy = Math.sign(dy || 1) * side;
        }
        webActiveShape.x = Math.min(sx, sx + dx);
        webActiveShape.y = Math.min(sy, sy + dy);
        webActiveShape.width = Math.abs(dx);
        webActiveShape.height = Math.abs(dy);
      }
      webLayer.updateLiveShape(webActiveShape);
      return;
    }

    if (!webActiveStroke) return;
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
    const list = coalesced.length > 0 ? coalesced : [e];
    let lastPt = null;
    for (const ce of list) {
      const p = webGuard.resolvePressure(ce.pressure, accepted.pointerType, false);
      webGuard.lastValidPressure = p;
      lastPt = toWebPoint(ce, p);
      webActiveStroke.points.push(lastPt);
    }

    const cfg = getToolConfig();
    if (webActiveStroke.tool === "pen" && cfg.smartShape && webHoldAnchor && lastPt) {
      const moved = Math.hypot(lastPt.x - webHoldAnchor.x, lastPt.y - webHoldAnchor.y);
      if (moved > 6) {
        webHoldAnchor = { x: lastPt.x, y: lastPt.y, t: performance.now() };
        webRecognizedShape = null;
        clearWebHoldTimer();
        if (webActiveStroke.points.length >= 3) {
          webHoldTimer = setTimeout(() => {
            if (!webActiveStroke) return;
            const rec = recognizeInkShape(webActiveStroke.points, {
              color: webActiveStroke.color,
              strokeWidth: resolveGeometryStrokeWidth(webActiveStroke.width),
              fillHatch: Boolean(cfg.fillHatch)
            });
            if (rec) {
              webRecognizedShape = rec;
              webLayer.updateLiveShape(rec);
            }
          }, 300);
        }
      }
    }

    if (!webRecognizedShape) {
      webLayer.updateLiveStroke(webActiveStroke);
    }
  });

  const handleWebEnd = (e, isCancel) => {
    if (webPanState && e.pointerId === webPanState.pointerId) {
      webPanState = null;
      webInputEl.style.cursor = "crosshair";
      return;
    }

    const ended = webGuard.end(e, isCancel);
    if (!ended.matched) return;

    if (webEraserPrev) {
      webEraserPrev = null;
      if (webEraserChanged) {
        webEraserChanged = false;
        store.commitWebChange(webLayer.strokes, webLayer.shapes);
        store.persist();
        syncToolbar();
      }
      return;
    }

    if (webActiveShape) {
      const sh = webActiveShape;
      webActiveShape = null;
      const tool = sh.originTool;
      delete sh.startX;
      delete sh.startY;
      delete sh.originTool;
      const valid = !isCancel && (
        tool === "line" || tool === "arrow"
          ? Math.hypot(sh.x2 - sh.x, sh.y2 - sh.y) >= 5
          : Math.max(sh.width, sh.height) >= 5
      );
      if (valid) {
        webLayer.commitShape(sh);
        store.commitWebChange(webLayer.strokes, webLayer.shapes);
        store.persist();
        syncToolbar();
      } else {
        webLayer.clearLiveShape();
      }
      return;
    }

    if (webActiveStroke) {
      clearWebHoldTimer();
      const stroke = webActiveStroke;
      const recShape = webRecognizedShape;
      webActiveStroke = null;
      webRecognizedShape = null;
      webHoldAnchor = null;
      const cfg = getToolConfig();
      const useTempInk = Boolean(cfg.tempInk || stroke.isTempInk || (stroke.tool === "pen" && e.ctrlKey));
      delete stroke.isTempInk;
      if (!isCancel && recShape) {
        if (useTempInk) {
          webLayer.addTempItem("shape", recShape);
          webLayer.clearLiveStroke();
        } else {
          webLayer.commitShape(recShape);
          store.commitWebChange(webLayer.strokes, webLayer.shapes);
          store.persist();
          syncToolbar();
        }
      } else if (!isCancel || stroke.points.length >= 2) {
        if (useTempInk) {
          webLayer.addTempItem("stroke", stroke);
          webLayer.clearLiveStroke();
        } else {
          webLayer.commitStroke(stroke);
          store.commitWebChange(webLayer.strokes, webLayer.shapes);
          store.persist();
          syncToolbar();
        }
      } else {
        webLayer.clearLiveStroke();
      }
    }
  };

  webInputEl.addEventListener("pointerup", (e) => handleWebEnd(e, false));
  webInputEl.addEventListener("pointercancel", (e) => handleWebEnd(e, true));
  webInputEl.addEventListener("contextmenu", (e) => e.preventDefault());
  webPaneEl.addEventListener("selectstart", (e) => {
    if (isWebLayerInteractive(state)) e.preventDefault();
  });

  // --- 7. Split-Screen Layout & Draggable Divider ---
  function applyLayout() {
    shellEl.style.flexDirection = state.swapped ? "row-reverse" : "row";
    if (state.mode === "web") {
      webPaneEl.style.display = "block";
      webPaneEl.style.flex = "1 1 100%";
      dividerEl.style.display = "none";
      boardPaneEl.style.display = "none";
    } else if (state.mode === "whiteboard") {
      webPaneEl.style.display = "none";
      dividerEl.style.display = "none";
      boardPaneEl.style.display = "block";
      boardPaneEl.style.flex = "1 1 100%";
    } else {
      webPaneEl.style.display = "block";
      dividerEl.style.display = "block";
      boardPaneEl.style.display = "block";
      webPaneEl.style.flex = `0 0 ${(state.splitRatio * 100).toFixed(2)}%`;
      boardPaneEl.style.flex = `1 1 ${((1 - state.splitRatio) * 100).toFixed(2)}%`;
    }
    webInputEl.style.pointerEvents = isWebLayerInteractive(state) ? "auto" : "none";
    whiteboard.resize();
    syncToolbar();
  }

  let dividerDragging = false;
  dividerEl.addEventListener("pointerdown", (e) => {
    dividerDragging = true;
    try { dividerEl.setPointerCapture(e.pointerId); } catch {}
  });
  dividerEl.addEventListener("pointermove", (e) => {
    if (!dividerDragging) return;
    const rect = shellEl.getBoundingClientRect();
    const raw = state.swapped
      ? (rect.right - e.clientX) / rect.width
      : (e.clientX - rect.left) / rect.width;
    state.splitRatio = Math.max(0.25, Math.min(0.85, raw));
    applyLayout();
  });
  dividerEl.addEventListener("pointerup", () => {
    dividerDragging = false;
  });

  // --- 8. OBS Perf HUD + Backup Import File Input + Shadow DOM Toolbar ---
  const perfHud = new ObsPerfHud({
    getMetrics: () => {
      const ws = webLayer.getStats();
      return {
        activeBands: ws.activeBands,
        estimatedVramMB: ws.estimatedVramMB,
        webStrokes: ws.strokeCount,
        boardStrokes: whiteboard.strokes.length,
        historyRenderCount: whiteboard.historyRenderCount
      };
    }
  });

  const timer = new ClassroomTimer();
  const fileInputEl = document.createElement("input");
  fileInputEl.type = "file";
  fileInputEl.accept = ".json,application/json";
  fileInputEl.style.display = "none";
  document.body.appendChild(fileInputEl);

  const toolbar = new ShadowToolbar({
    onAction: (act) => handleAction(act),
    showExit: typeof options.onExit === "function"
  });

  function resetWebLiveState() {
    clearWebHoldTimer();
    webActiveStroke = null;
    webActiveShape = null;
    webRecognizedShape = null;
    webLayer.clearLiveStroke();
    webLayer.updateLiveShape(null);
  }

  function enterWebScratch() {
    if (!store.enterWebScratch()) return;
    resetWebLiveState();
    webLayer.setStrokes([], []);
    syncToolbar();
  }

  function exitWebScratch() {
    if (!store.exitWebScratch()) return;
    resetWebLiveState();
    webLayer.setStrokes(store.webStrokes, store.webShapes);
    syncToolbar();
  }

  let paneFullscreenDepth = 0;
  let prevPaneOverflow = "";
  const onPaneFullscreenEnter = () => {
    if (paneFullscreenDepth === 0) {
      prevPaneOverflow = webPaneEl.style.overflow;
      webPaneEl.style.overflow = "hidden";
      enterWebScratch();
    }
    paneFullscreenDepth += 1;
  };
  const onPaneFullscreenExit = () => {
    if (paneFullscreenDepth === 0) return;
    paneFullscreenDepth -= 1;
    if (paneFullscreenDepth === 0) {
      webPaneEl.style.overflow = prevPaneOverflow;
      exitWebScratch();
    }
  };
  webStageEl.addEventListener("suanxin-ink:pane-fullscreen-enter", onPaneFullscreenEnter);
  webStageEl.addEventListener("suanxin-ink:pane-fullscreen-exit", onPaneFullscreenExit);

  async function exportWhiteboardPng(download = true) {
    const page = store.getActiveBoardPage();
    const blob = await exportWhiteboardPageToPngBlob(page, whiteboard.bitmapCache, {
      fallbackWidth: whiteboard.cssWidth || 1280,
      fallbackHeight: whiteboard.cssHeight || 720
    });
    if (download) {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      triggerFileDownload(blob, `suanxin-board-p${store.activeBoardIndex + 1}-${stamp}.png`);
      toolbar.showToast("已导出当前白板高清 PNG");
    }
    return blob;
  }

  async function exportBackupJson(download = true) {
    await store.persist();
    const payload = await exportStorageToBackupJson(storage);
    if (download) {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      triggerFileDownload(blob, `suanxin-ink-backup-${stamp}.json`);
      toolbar.showToast(`已备份 ${payload.pageCount} 个页面 / ${payload.blobCount} 张截图`);
    }
    return payload;
  }

  async function importBackupJson(payload) {
    const res = await importBackupJsonToStorage(storage, payload);
    const snap = await store.loadCurrent();
    webLayer.setStrokes(snap.webStrokes);
    webLayer.setShapes(snap.webShapes || []);
    await whiteboard.loadPageData(snap.activeBoardPage);
    syncToolbar();
    toolbar.showToast(`已恢复 ${res.importedPages} 个页面 / ${res.importedBlobs} 张截图`);
    return res;
  }

  fileInputEl.addEventListener("change", async () => {
    const file = fileInputEl.files?.[0];
    fileInputEl.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await importBackupJson(json);
    } catch (err) {
      toolbar.showToast(`恢复失败: ${err.message || "文件格式错误"}`, 3500);
    }
  });

  function syncToolbar() {
    const snap = store.getSnapshot();
    const canUndo = state.lastActiveSurface === "web" ? snap.canUndoWeb : snap.canUndoBoard;
    const canRedo = state.lastActiveSurface === "web" ? snap.canRedoWeb : snap.canRedoBoard;
    toolbar.renderState({
      mode: state.mode,
      swapped: state.swapped,
      webAnnotationEnabled: state.webAnnotationEnabled,
      whiteboardLocked: snap.whiteboardLocked,
      hudVisible: state.hudVisible,
      timerVisible: state.timerVisible,
      paperTemplate: snap.activeBoardPage?.paperTemplate || "dot",
      tool: state.tool,
      penColor: state.penColor,
      hlColor: state.hlColor,
      penWidth: state.penWidth,
      shapeWidth: state.shapeWidth,
      algoWidth: state.algoWidth,
      fillHatch: state.fillHatch,
      smartShape: state.smartShape,
      tempInk: state.tempInk,
      canUndo,
      canRedo,
      activeBoardIndex: snap.activeBoardIndex,
      boardPageCount: snap.boardPages.length,
      zoom: state.zoom
    });
  }

  async function handleAction(act) {
    if (act === "exit" && typeof options.onExit === "function") {
      options.onExit();
      return;
    }
    if (act.startsWith("mode:")) {
      state.mode = act.slice(5);
      if (state.mode === "whiteboard") state.lastActiveSurface = "whiteboard";
      else if (state.mode === "web") state.lastActiveSurface = "web";
      applyLayout();
      return;
    }
    if (act === "swap") {
      state.swapped = !state.swapped;
      applyLayout();
      return;
    }
    if (act === "lockBoard") {
      store.setWhiteboardLocked(!store.whiteboardLocked);
      syncToolbar();
      return;
    }
    if (act === "toggleWebAnnot") {
      state.webAnnotationEnabled = !state.webAnnotationEnabled;
      if (!state.webAnnotationEnabled && state.mode === "split" && state.lastActiveSurface === "web") {
        state.lastActiveSurface = "whiteboard";
      }
      applyLayout();
      toolbar.showToast(
        state.webAnnotationEnabled
          ? "网页批注已开启（左侧网页可直接标注）"
          : "网页批注已暂停（左侧可自由浏览点击，右侧白板照常书写）"
      );
      return;
    }
    if (act.startsWith("tool:")) {
      if (whiteboard.inlineEditor?.isOpen()) whiteboard.inlineEditor.commitAndClose();
      state.tool = act.slice(5);
      applyLayout();
      return;
    }
    if (act.startsWith("color:")) {
      const hex = act.slice(6);
      if (state.tool === "highlighter") state.hlColor = hex;
      else state.penColor = hex;
      if (state.lastActiveSurface === "whiteboard") {
        whiteboard.applyColorToSelection(hex);
      }
      syncToolbar();
      return;
    }
    if (act.startsWith("width:")) {
      const res = setActiveCategoryWidth(state, Number(act.slice(6)));
      if (state.lastActiveSurface === "whiteboard") {
        whiteboard.applyWidthToSelection(res.width, res.category);
      }
      syncToolbar();
      return;
    }
    if (act.startsWith("widthDelta:")) {
      const delta = Number(act.slice(11)) || 0;
      const res = setActiveCategoryWidth(state, getActiveCategoryWidth(state) + delta);
      if (state.lastActiveSurface === "whiteboard") {
        whiteboard.applyWidthToSelection(res.width, res.category);
      }
      syncToolbar();
      return;
    }
    if (act === "toggleFillHatch") {
      state.fillHatch = !state.fillHatch;
      whiteboard.toggleSelectionHatch();
      syncToolbar();
      return;
    }
    if (act === "toggleSmartShape") {
      state.smartShape = !state.smartShape;
      toolbar.showToast(state.smartShape ? "智能图形已开启（落笔停顿 300ms 规整）" : "智能图形已关闭");
      syncToolbar();
      return;
    }
    if (act === "toggleTempInk") {
      state.tempInk = !state.tempInk;
      toolbar.showToast(state.tempInk ? "临时笔已开启（1.8 秒后自动淡出）" : "临时笔已关闭");
      syncToolbar();
      return;
    }
    if (act === "resetCounters") {
      whiteboard.resetNodeCounter();
      whiteboard.resetStepCounter();
      toolbar.showToast("节点与步骤编号已重置为 1");
      return;
    }
    if (act === "undo") {
      if (state.lastActiveSurface === "web") {
        if (store.undoWeb()) {
          webLayer.setStrokes(store.webStrokes);
          webLayer.setShapes(store.webShapes);
          await store.persist();
        }
      } else if (store.undoBoard()) {
        await whiteboard.loadPageData(store.getActiveBoardPage());
        await store.persist();
      }
      syncToolbar();
      return;
    }
    if (act === "redo") {
      if (state.lastActiveSurface === "web") {
        if (store.redoWeb()) {
          webLayer.setStrokes(store.webStrokes);
          webLayer.setShapes(store.webShapes);
          await store.persist();
        }
      } else if (store.redoBoard()) {
        await whiteboard.loadPageData(store.getActiveBoardPage());
        await store.persist();
      }
      syncToolbar();
      return;
    }
    if (act === "clearWeb") {
      if (webLayer.strokes.length > 0 || webLayer.shapes.length > 0) {
        webLayer.clearAll();
        store.commitWebChange([], []);
        await store.persist();
        syncToolbar();
      }
      return;
    }
    if (act === "clearBoard") {
      // Preserve locked items (R10)
      const removed = whiteboard.clearUnlocked();
      if (removed) {
        await store.persist();
        syncToolbar();
      }
      return;
    }
    if (act === "pagePrev") {
      if (store.selectBoardPage(store.activeBoardIndex - 1)) {
        await whiteboard.loadPageData(store.getActiveBoardPage());
        await store.persist();
        syncToolbar();
      }
      return;
    }
    if (act === "pageNext") {
      if (store.selectBoardPage(store.activeBoardIndex + 1)) {
        await whiteboard.loadPageData(store.getActiveBoardPage());
        await store.persist();
        syncToolbar();
      }
      return;
    }
    if (act === "pageAdd") {
      store.addBoardPage();
      await whiteboard.loadPageData(store.getActiveBoardPage());
      await store.persist();
      syncToolbar();
      return;
    }
    if (act === "zoomReset") {
      whiteboard.resetView();
      return;
    }
    if (act === "exportPng") {
      await exportWhiteboardPng(true);
      return;
    }
    if (act === "exportBackup") {
      await exportBackupJson(true);
      return;
    }
    if (act === "importBackup") {
      fileInputEl.click();
      return;
    }
    if (act === "toggleHud") {
      state.hudVisible = perfHud.toggle();
      syncToolbar();
      return;
    }
    if (act === "toggleTimer") {
      state.timerVisible = timer.toggle();
      syncToolbar();
      return;
    }
    if (act === "lockImage") {
      whiteboard.lockSelectedImage();
      syncToolbar();
      return;
    }
    if (act === "unlockImages") {
      whiteboard.unlockAllImages();
      syncToolbar();
      return;
    }
    if (act.startsWith("paper:")) {
      const tpl = act.slice(6);
      store.getActiveBoardPage().paperTemplate = tpl;
      whiteboard.setPaperTemplate(tpl);
      await store.persist();
      syncToolbar();
      return;
    }
    if (act.startsWith("insert:")) {
      const kind = act.slice(7);
      if (state.mode === "web") {
        state.mode = "split";
        applyLayout();
      }
      state.lastActiveSurface = "whiteboard";
      state.tool = "browse";
      applyLayout();
      if (kind === "web-card") {
        whiteboard.insertWebCard("", "互动课件");
        toolbar.showToast("已插入网页卡片（双击或点「激活」打开地址栏）");
      } else {
        whiteboard.insertAlgorithmPrimitive(kind, state.penColor);
        toolbar.showToast("已插入教学图元（双击可原位编辑）");
      }
      return;
    }
  }

  // --- 9. Keyboard Shortcuts & System Screenshot Ctrl+V Paste ---
  const onKeyDown = (e) => {
    if (whiteboard.inlineEditor?.isFocused()) return;
  if (whiteboard.inlineEditor?.isOpen()) {
    whiteboard.inlineEditor.commitAndClose();
  }
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;

    if (e.key === "Escape") {
      if (whiteboard.webCardCtrl?.activeCard) {
        whiteboard.webCardCtrl.deactivate();
        e.preventDefault();
      }
      return;
    }
    if (e.code === "Space") {
      whiteboard.setSpacePressed(true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      handleAction("toggleHud");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      handleAction(e.shiftKey ? "redo" : "undo");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      handleAction("redo");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
      if (whiteboard.cloneSelection()) e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      handleAction("lockImage");
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (whiteboard.deleteSelectedItem()) {
        e.preventDefault();
      }
      return;
    }
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (whiteboard.selection.length === 1 && whiteboard.selection[0].kind === "shape") {
        const sh = getItemObject(whiteboard.selection[0], whiteboard.getPageModel());
        if (sh && !sh.locked) {
          e.preventDefault();
          whiteboard.openEditorForShape(sh);
          return;
        }
      }
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "w") {
      e.preventDefault();
      handleAction("toggleWebAnnot");
      return;
    }
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      handleAction("resetCounters");
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "p") handleAction("tool:pen");
      else if (k === "h") handleAction("tool:highlighter");
      else if (k === "e") handleAction("tool:eraser");
      else if (k === "k") handleAction("tool:laser");
      else if (k === "v") handleAction("tool:browse");
      else if (k === "l") handleAction("tool:line");
      else if (k === "a") handleAction("tool:arrow");
      else if (k === "r") handleAction("tool:rect");
      else if (k === "d") handleAction("tool:diamond");
      else if (k === "o") handleAction("tool:ellipse");
      else if (k === "t") handleAction("tool:text");
      else if (k === "s") handleAction("tool:array");
      else if (k === "g") handleAction("tool:matrix");
      else if (k === "n") handleAction("tool:graph-node");
      else if (k === "f") handleAction("toggleFillHatch");
      else if (e.key === "Tab") {
        e.preventDefault();
        toolbar.toggleCollapse();
      } else if (e.key === "PageUp") {
        e.preventDefault();
        handleAction("pagePrev");
      } else if (e.key === "PageDown") {
        e.preventDefault();
        handleAction("pageNext");
      } else if (e.key === "[" || e.key === "]") {
        const cat = getToolWidthCategory(state.tool);
        const presets = CATEGORY_WIDTH_PRESETS[cat] || CATEGORY_WIDTH_PRESETS.pen;
        const curW = getActiveCategoryWidth(state);
        let cur = presets.findIndex((w) => Math.abs(w - curW) < 0.35);
        if (cur < 0) cur = 1;
        const nextIdx = e.key === "[" ? Math.max(0, cur - 1) : Math.min(presets.length - 1, cur + 1);
        handleAction(`width:${presets[nextIdx]}`);
      } else if (/^[1-5]$/.test(e.key)) {
        const palette = state.tool === "highlighter" ? HL_COLORS : PEN_COLORS;
        const chosen = palette[Number(e.key) - 1];
        if (chosen) handleAction(`color:${chosen.hex}`);
      }
    }
  };

  const onKeyUp = (e) => {
    if (e.code === "Space") whiteboard.setSpacePressed(false);
  };

  async function pasteImageBlob(blob) {
    if (state.mode === "web") {
      state.mode = "split";
      applyLayout();
    }
    state.lastActiveSurface = "whiteboard";
    state.tool = "browse";
    applyLayout();

    const blobId = `blob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await storage.saveBlob(blobId, blob);
    return whiteboard.addPastedImageBlob(blobId, blob);
  }

  const onPaste = async (e) => {
    if (whiteboard.inlineEditor?.isOpen()) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith("image/")) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          await pasteImageBlob(blob);
          break;
        }
      }
    }
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("paste", onPaste);

  // --- 10. SPA URL Watcher ---
  const urlWatcher = createSpaUrlWatcher(async ({ url, keyChanged }) => {
    if (!keyChanged) return;
    const { snapshot } = await store.switchUrl(url);
    webLayer.setStrokes(snapshot.webStrokes);
    webLayer.setShapes(snapshot.webShapes || []);
    await whiteboard.loadPageData(snapshot.activeBoardPage);
    syncToolbar();
  }, options.normalizeUrlOptions);

  // Initial state hydration
  const readyPromise = store.loadCurrent().then(async (snap) => {
    webLayer.setStrokes(snap.webStrokes);
    webLayer.setShapes(snap.webShapes || []);
    await whiteboard.loadPageData(snap.activeBoardPage);
    applyLayout();
    return snap;
  });

  return {
    readyPromise,
    store,
    webLayer,
    whiteboard,
    perfHud,
    timer,
    setMode: (mode) => handleAction(`mode:${mode}`),
    setTool: (tool) => handleAction(`tool:${tool}`),
    swapSides: () => handleAction("swap"),
    setWebAnnotationEnabled: (enabled) => {
      state.webAnnotationEnabled = Boolean(enabled);
      if (!state.webAnnotationEnabled && state.mode === "split" && state.lastActiveSurface === "web") {
        state.lastActiveSurface = "whiteboard";
      }
      applyLayout();
    },
    toggleWebAnnotation: () => handleAction("toggleWebAnnot"),
    enterWebScratch,
    exitWebScratch,
    setWhiteboardLocked: (locked) => {
      store.setWhiteboardLocked(locked);
      syncToolbar();
    },
    addBoardPage: () => handleAction("pageAdd"),
    pasteImageBlob,
    exportWhiteboardPng,
    exportBackupJson,
    importBackupJson,
    togglePerfHud: () => handleAction("toggleHud"),
    getState: () => ({
      ...state,
      store: store.getSnapshot()
    }),
    destroy() {
      webStageEl.removeEventListener("suanxin-ink:pane-fullscreen-enter", onPaneFullscreenEnter);
      webStageEl.removeEventListener("suanxin-ink:pane-fullscreen-exit", onPaneFullscreenExit);
      if (paneFullscreenDepth > 0) {
        webPaneEl.style.overflow = prevPaneOverflow;
        paneFullscreenDepth = 0;
        store.exitWebScratch();
      }
      urlWatcher.dispose();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("resize", resizeWebLaser);
      if (webLaserRaf) cancelAnimationFrame(webLaserRaf);
      webLaserCanvas.remove();
      fileInputEl.remove();
      perfHud.destroy();
      timer.destroy();
      webLayer.destroy();
      whiteboard.destroy();
      toolbar.destroy();
      if (originalParent) {
        originalParent.insertBefore(contentRoot, originalNextSibling);
      }
      shellEl.remove();
      styleTag.remove();
      window.dispatchEvent(new CustomEvent("suanxin-ink:destroy"));
    }
  };
}
