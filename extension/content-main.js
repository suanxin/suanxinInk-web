// SPDX-License-Identifier: Apache-2.0

import { SegmentedAnnotationLayer } from "./shared/src/p3/band-layer.js";
import { createSpaUrlWatcher, normalizeUrlKey } from "./shared/src/p3/url-router.js";
import { PointerStrokeGuard } from "./shared/src/sdk/input-guard.js";
import { createSdkIndexedDbStorage, createSdkMemoryStorage } from "./shared/src/sdk/storage.js";
import { findPrimaryScrollContainer } from "./scroll-target.js";

/**
 * Content Script webpage annotation engine for arbitrary third-party websites
 * (Luogu, Codeforces, AtCoder, SPA docs, etc.).
 * Automatically mounts inside the page's real scrolling container so:
 *  1) Mouse wheel scrolling works natively even while annotation mode is active;
 *  2) Annotations scroll 1:1 with page content via browser-native compositing (0 JS redraws).
 */
export function initExtensionContentScript(runtimeApi = globalThis.chrome?.runtime) {
  const storage = typeof indexedDB !== "undefined"
    ? createSdkIndexedDbStorage("suanxin_ink_ext_web_v1")
    : createSdkMemoryStorage();

  let state = {
    annotateEnabled: false,
    tool: "pen",
    penColor: "#dc2626",
    hlColor: "#fde047",
    penWidth: 4,
    hlWidth: 22,
    eraserRadius: 14
  };

  let currentUrlKey = normalizeUrlKey(window.location.href);
  let target = null; // { kind: "document"|"element", scrollEl, mountEl }
  let layer = null;
  let inputEl = null;
  let badgeEl = null;
  let laserCanvas = null;
  let laserCtx = null;
  let laserPoints = [];
  let laserRaf = null;

  const guard = new PointerStrokeGuard();
  let activeStroke = null;
  let eraserPrev = null;
  let eraserChanged = false;
  let panState = null;

  let undoStack = [];
  let redoStack = [];
  const maxUndo = 50;

  function syncOverlayBounds() {
    if (!layer || !inputEl || !target) return;
    // Temporarily collapse overlay/input height so we measure true content scrollHeight without feedback growth
    inputEl.style.width = "0px";
    inputEl.style.height = "0px";
    layer.overlayEl.style.width = "0px";
    layer.overlayEl.style.height = "0px";

    let w, h;
    if (target.kind === "element") {
      w = Math.max(target.scrollEl.scrollWidth || 0, target.scrollEl.clientWidth || 0);
      h = Math.max(target.scrollEl.scrollHeight || 0, target.scrollEl.clientHeight || 0);
    } else {
      w = Math.max(document.documentElement.scrollWidth || 0, document.body.scrollWidth || 0, window.innerWidth);
      h = Math.max(document.documentElement.scrollHeight || 0, document.body.scrollHeight || 0, window.innerHeight);
    }
    inputEl.style.width = `${w}px`;
    inputEl.style.height = `${h}px`;
    layer.overlayEl.style.width = `${w}px`;
    layer.overlayEl.style.height = `${h}px`;
  }

  function unmountLayer() {
    if (layer) {
      layer.destroy();
      layer = null;
    }
    if (inputEl) {
      inputEl.remove();
      inputEl = null;
    }
  }

  function ensureMounted(preferredTarget = null) {
    const resolved = preferredTarget || findPrimaryScrollContainer(document, window);
    // If already mounted on the same container, just refresh bounds
    if (layer && target && target.mountEl === resolved.mountEl) {
      syncOverlayBounds();
      return;
    }

    const existingStrokes = layer ? structuredClone(layer.strokes) : [];
    unmountLayer();

    target = resolved;
    const mountEl = target.mountEl;
    if (getComputedStyle(mountEl).position === "static") {
      mountEl.style.position = "relative";
    }

    layer = new SegmentedAnnotationLayer({
      contentEl: mountEl,
      scrollEl: target.scrollEl,
      bandHeight: 1024,
      showBandGuides: false,
      blendMode: "multiply"
    });
    layer.overlayEl.style.zIndex = "2147480000";

    inputEl = document.createElement("div");
    inputEl.className = "sx-ext-web-input";
    inputEl.style.cssText =
      "position:absolute;left:0;top:0;z-index:2147480005;touch-action:none;cursor:crosshair;pointer-events:none;";
    mountEl.appendChild(inputEl);

    if (!badgeEl) {
      badgeEl = document.createElement("div");
      badgeEl.className = "sx-ext-annotate-badge";
      badgeEl.textContent = "算心网页批注中";
      badgeEl.style.cssText =
        "position:fixed;top:10px;right:12px;z-index:2147480012;padding:4px 10px;border-radius:999px;" +
        "background:rgba(22,163,74,0.9);color:#fff;font-size:12px;font-family:sans-serif;" +
        "pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,0.2);display:none;";
      document.body.appendChild(badgeEl);
    }

    if (!laserCanvas) {
      laserCanvas = document.createElement("canvas");
      laserCanvas.className = "sx-ext-web-laser";
      laserCanvas.style.cssText =
        "position:fixed;inset:0;pointer-events:none;z-index:2147480010;";
      document.body.appendChild(laserCanvas);
      laserCtx = laserCanvas.getContext("2d");

      const resizeLaser = () => {
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        laserCanvas.width = Math.round(window.innerWidth * dpr);
        laserCanvas.height = Math.round(window.innerHeight * dpr);
        laserCanvas.style.width = `${window.innerWidth}px`;
        laserCanvas.style.height = `${window.innerHeight}px`;
        syncOverlayBounds();
      };
      resizeLaser();
      window.addEventListener("resize", resizeLaser);
    }

    syncOverlayBounds();
    bindInputEvents();
    if (existingStrokes.length > 0) {
      layer.setStrokes(existingStrokes);
    }
  }

  // Dynamically detect if the user actually scrolls an inner container when strokes are empty
  const onAnyScroll = (e) => {
    const el = e.target;
    if (!layer || layer.strokes.length > 0 || !el || el === document || el === window) return;
    if (!(el instanceof HTMLElement)) return;
    if (el === target?.scrollEl) return;
    if (el.scrollHeight <= el.clientHeight + 24) return;
    const rect = el.getBoundingClientRect();
    if (rect.width >= window.innerWidth * 0.35 && rect.height >= window.innerHeight * 0.35) {
      ensureMounted({ kind: "element", scrollEl: el, mountEl: el });
      syncPointerMode();
    }
  };
  document.addEventListener("scroll", onAnyScroll, true);

  function renderLaser() {
    if (!laserCtx) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    laserCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    laserCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    const now = performance.now();
    const ttl = 850;
    laserPoints = laserPoints.filter((p) => now - p.t < ttl);
    if (laserPoints.length === 0) return;

    laserCtx.save();
    laserCtx.lineCap = "round";
    for (let i = 1; i < laserPoints.length; i++) {
      const p0 = laserPoints[i - 1];
      const p1 = laserPoints[i];
      const alpha = Math.max(0, 1 - (now - p1.t) / ttl);
      laserCtx.strokeStyle = `rgba(239, 68, 68, ${(alpha * 0.85).toFixed(3)})`;
      laserCtx.lineWidth = 2 + 5 * alpha;
      laserCtx.beginPath();
      laserCtx.moveTo(p0.x, p0.y);
      laserCtx.lineTo(p1.x, p1.y);
      laserCtx.stroke();
    }
    const tip = laserPoints[laserPoints.length - 1];
    laserCtx.fillStyle = "rgba(239, 68, 68, 0.9)";
    laserCtx.beginPath();
    laserCtx.arc(tip.x, tip.y, 6, 0, Math.PI * 2);
    laserCtx.fill();
    laserCtx.restore();

    if (!laserRaf) {
      laserRaf = requestAnimationFrame(() => {
        laserRaf = null;
        renderLaser();
      });
    }
  }

  /**
   * Measuring relative to layer.overlayEl.getBoundingClientRect() is mathematically exact
   * for BOTH document-scrolling pages AND inner-container SPA scrolling pages!
   */
  function toPagePoint(e, pressure) {
    const rect = layer.overlayEl.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure
    };
  }

  async function saveCurrentUrl() {
    if (!layer) return;
    await storage.savePage(currentUrlKey, {
      webStrokes: layer.strokes,
      boardPages: [],
      activeBoardIndex: 0
    });
  }

  function pushUndo(prevStrokes) {
    undoStack.push(structuredClone(prevStrokes));
    if (undoStack.length > maxUndo) undoStack.shift();
    redoStack = [];
  }

  function syncPointerMode() {
    if (!inputEl) return;
    syncOverlayBounds();
    const interactive = state.annotateEnabled && state.tool !== "browse";
    inputEl.style.pointerEvents = interactive ? "auto" : "none";
    if (badgeEl) {
      badgeEl.style.display = interactive ? "block" : "none";
    }
  }

  function bindInputEvents() {
    inputEl.addEventListener("pointerdown", (e) => {
      if (!state.annotateEnabled || state.tool === "browse") return;

      // GAOMON M6 right-click side button drags to scroll the real scroll container
      if (e.button === 2 || e.button === 1) {
        e.preventDefault();
        try { inputEl.setPointerCapture(e.pointerId); } catch {}
        panState = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: target.kind === "element" ? target.scrollEl.scrollLeft : window.scrollX,
          origY: target.kind === "element" ? target.scrollEl.scrollTop : window.scrollY
        };
        inputEl.style.cursor = "grabbing";
        return;
      }

      const started = guard.begin(e);
      if (!started) return;
      try { inputEl.setPointerCapture(e.pointerId); } catch {}

      if (state.tool === "laser") {
        laserPoints.push({ x: e.clientX, y: e.clientY, t: performance.now() });
        renderLaser();
        return;
      }

      const pt = toPagePoint(e, started.pressure);
      if (state.tool === "eraser") {
        eraserPrev = pt;
        eraserChanged = false;
        const prevSnapshot = structuredClone(layer.strokes);
        const hit = layer.eraseBySegment(pt.x, pt.y, pt.x, pt.y, state.eraserRadius);
        if (hit.length > 0) {
          pushUndo(prevSnapshot);
          eraserChanged = true;
        }
        return;
      }

      const isHl = state.tool === "highlighter";
      activeStroke = {
        id: `ext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: state.tool,
        color: isHl ? state.hlColor : state.penColor,
        width: isHl ? state.hlWidth : state.penWidth,
        alpha: isHl ? 0.36 : 1,
        points: [pt]
      };
      layer.beginLiveStroke(activeStroke);
    });

    inputEl.addEventListener("pointermove", (e) => {
      if (panState && e.pointerId === panState.pointerId) {
        const nextX = panState.origX - (e.clientX - panState.startX);
        const nextY = panState.origY - (e.clientY - panState.startY);
        if (target.kind === "element") {
          target.scrollEl.scrollLeft = nextX;
          target.scrollEl.scrollTop = nextY;
        } else {
          window.scrollTo(nextX, nextY);
        }
        return;
      }

      const accepted = guard.acceptMove(e);
      if (!accepted) return;

      if (state.tool === "laser") {
        laserPoints.push({ x: e.clientX, y: e.clientY, t: performance.now() });
        renderLaser();
        return;
      }

      if (state.tool === "eraser" && eraserPrev) {
        const pt = toPagePoint(e, accepted.pressure);
        const prevSnapshot = !eraserChanged ? structuredClone(layer.strokes) : null;
        const hit = layer.eraseBySegment(eraserPrev.x, eraserPrev.y, pt.x, pt.y, state.eraserRadius);
        if (hit.length > 0) {
          if (prevSnapshot) pushUndo(prevSnapshot);
          eraserChanged = true;
        }
        eraserPrev = pt;
        return;
      }

      if (!activeStroke) return;
      const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
      const list = coalesced.length > 0 ? coalesced : [e];
      for (const ce of list) {
        const p = guard.resolvePressure(ce.pressure, accepted.pointerType, false);
        guard.lastValidPressure = p;
        activeStroke.points.push(toPagePoint(ce, p));
      }
      layer.updateLiveStroke(activeStroke);
    });

    const endHandler = async (e, isCancel) => {
      if (panState && e.pointerId === panState.pointerId) {
        panState = null;
        inputEl.style.cursor = "crosshair";
        return;
      }
      const ended = guard.end(e, isCancel);
      if (!ended.matched) return;

      if (eraserPrev) {
        eraserPrev = null;
        if (eraserChanged) {
          eraserChanged = false;
          await saveCurrentUrl();
        }
        return;
      }

      if (activeStroke) {
        const stroke = activeStroke;
        activeStroke = null;
        if (!isCancel || stroke.points.length >= 2) {
          pushUndo(layer.strokes);
          layer.commitStroke(stroke);
          await saveCurrentUrl();
        } else {
          layer.clearLiveStroke();
        }
      }
    };

    inputEl.addEventListener("pointerup", (e) => endHandler(e, false));
    inputEl.addEventListener("pointercancel", (e) => endHandler(e, true));
    inputEl.addEventListener("contextmenu", (e) => e.preventDefault());
    document.addEventListener("selectstart", (e) => {
      if (state.annotateEnabled && state.tool !== "browse") e.preventDefault();
    });
  }

  async function loadForCurrentUrl() {
    const saved = await storage.getPage(currentUrlKey);
    const strokes = saved?.webStrokes || [];
    if (strokes.length > 0 || state.annotateEnabled) {
      ensureMounted();
      layer.setStrokes(strokes);
      syncPointerMode();
    } else if (layer) {
      layer.clearAll();
    }
    undoStack = [];
    redoStack = [];
  }

  // --- Region Capture Overlay (captureVisibleTab -> Side Panel Whiteboard) ---
  function beginCropOverlay() {
    const existing = document.querySelector(".sx-ext-crop-overlay");
    if (existing) existing.remove();

    const mask = document.createElement("div");
    mask.className = "sx-ext-crop-overlay";
    mask.style.cssText =
      "position:fixed;inset:0;z-index:2147483640;background:rgba(15,23,42,0.28);cursor:crosshair;user-select:none;";

    const hint = document.createElement("div");
    hint.textContent = "拖拽框选要截入白板的区域（ESC 取消）";
    hint.style.cssText =
      "position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;padding:6px 14px;border-radius:999px;font-size:13px;font-family:sans-serif;pointer-events:none;";
    mask.appendChild(hint);

    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;border:2px solid #38bdf8;background:rgba(56,189,248,0.14);display:none;pointer-events:none;";
    mask.appendChild(box);
    document.body.appendChild(mask);

    let drag = null;
    const cleanup = () => {
      window.removeEventListener("keydown", onEsc);
      mask.remove();
    };
    const onEsc = (e) => {
      if (e.key === "Escape") cleanup();
    };
    window.addEventListener("keydown", onEsc);

    mask.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { mask.setPointerCapture(e.pointerId); } catch {}
      drag = { x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY };
      box.style.display = "block";
      box.style.left = `${drag.x1}px`;
      box.style.top = `${drag.y1}px`;
      box.style.width = "0px";
      box.style.height = "0px";
    });

    mask.addEventListener("pointermove", (e) => {
      if (!drag) return;
      drag.x2 = e.clientX;
      drag.y2 = e.clientY;
      box.style.left = `${Math.min(drag.x1, drag.x2)}px`;
      box.style.top = `${Math.min(drag.y1, drag.y2)}px`;
      box.style.width = `${Math.abs(drag.x2 - drag.x1)}px`;
      box.style.height = `${Math.abs(drag.y2 - drag.y1)}px`;
    });

    mask.addEventListener("pointerup", () => {
      if (!drag) return;
      const sel = { ...drag };
      drag = null;
      cleanup();
      if (Math.abs(sel.x2 - sel.x1) < 12 || Math.abs(sel.y2 - sel.y1) < 12) return;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          runtimeApi?.sendMessage?.({
            type: "SX_CROP_REGION_SELECTED",
            selection: sel,
            viewport: { width: window.innerWidth, height: window.innerHeight }
          });
        });
      });
    });
  }

  async function applyState(nextState) {
    state = { ...state, ...(nextState || {}) };
    if (state.annotateEnabled) {
      ensureMounted();
      await loadForCurrentUrl();
    }
    syncPointerMode();
  }

  async function handleWebCommand(cmd) {
    ensureMounted();
    if (cmd === "undo" && undoStack.length > 0) {
      redoStack.push(structuredClone(layer.strokes));
      layer.setStrokes(undoStack.pop());
      await saveCurrentUrl();
      return { ok: true, count: layer.strokes.length };
    }
    if (cmd === "redo" && redoStack.length > 0) {
      undoStack.push(structuredClone(layer.strokes));
      layer.setStrokes(redoStack.pop());
      await saveCurrentUrl();
      return { ok: true, count: layer.strokes.length };
    }
    if (cmd === "clearWeb") {
      if (layer.strokes.length > 0) {
        pushUndo(layer.strokes);
        layer.clearAll();
        await saveCurrentUrl();
      }
      return { ok: true, count: 0 };
    }
    return { ok: false };
  }

  runtimeApi?.onMessage?.addListener((msg, _sender, sendResponse) => {
    (async () => {
      if (!msg || typeof msg.type !== "string") return sendResponse({ ok: false });
      if (msg.type === "SX_SYNC_STATE") {
        await applyState(msg.state);
        return sendResponse({ ok: true, mountKind: target?.kind || "none" });
      }
      if (msg.type === "SX_WEB_COMMAND") {
        const res = await handleWebCommand(msg.command);
        return sendResponse(res);
      }
      if (msg.type === "SX_BEGIN_CROP_OVERLAY") {
        beginCropOverlay();
        return sendResponse({ ok: true });
      }
      return sendResponse({ ok: false });
    })();
    return true;
  });

  const watcher = createSpaUrlWatcher(async ({ url, keyChanged }) => {
    if (!keyChanged) return;
    currentUrlKey = normalizeUrlKey(url);
    await loadForCurrentUrl();
    runtimeApi?.sendMessage?.({ type: "SX_CONTENT_URL_CHANGED", url });
  });

  if (runtimeApi?.sendMessage) {
    runtimeApi.sendMessage({ type: "SX_GET_STATE" }, (resp) => {
      if (resp?.ok && resp.state) applyState(resp.state);
      else loadForCurrentUrl();
    });
  } else {
    loadForCurrentUrl();
  }

  return {
    applyState,
    handleWebCommand,
    beginCropOverlay,
    getLayer: () => layer,
    getTarget: () => target,
    destroy() {
      document.removeEventListener("scroll", onAnyScroll, true);
      watcher.dispose();
      unmountLayer();
      badgeEl?.remove();
      laserCanvas?.remove();
    }
  };
}

if (typeof chrome !== "undefined" && chrome.runtime?.id) {
  window.__SUANXIN_INK_EXT__ = initExtensionContentScript(chrome.runtime);
}
