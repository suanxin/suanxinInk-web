// SPDX-License-Identifier: Apache-2.0

import { SegmentedAnnotationLayer } from "./band-layer.js";
import { computeStrokeBBox, hitTestStrokesBySegment, renderStrokeToContext } from "./band-model.js";
import { buildProblemArticleHtml } from "./mock-content.js";
import { createIndexedDbStorage, createUrlStateController } from "./storage.js";
import { createSpaUrlWatcher } from "./url-router.js";
import { downloadJson } from "./exp1-input.js";

export function mountExp4ToolsUrl(rootEl) {
  rootEl.innerHTML = `
    <div class="p3-panel-grid">
      <div class="p3-controls-bar">
        <div class="p3-btn-group">
          <button id="exp4-tool-pen" class="p3-btn p3-btn-active">画笔</button>
          <button id="exp4-tool-hl" class="p3-btn">荧光笔（同笔不叠加）</button>
          <button id="exp4-tool-eraser" class="p3-btn">整笔橡皮擦</button>
        </div>
        <label class="p3-toggle">
          <span>荧光笔混合:</span>
          <select id="exp4-blend">
            <option value="multiply" selected>CSS multiply（浅色底字更清）</option>
            <option value="normal">normal（source-over 通用）</option>
          </select>
        </label>
        <label class="p3-toggle">
          <span>橡皮半径:</span>
          <input type="range" id="exp4-eraser-r" min="6" max="32" value="14">
          <span id="exp4-eraser-r-val">14px</span>
        </label>
        <button id="exp4-gen-500" class="p3-btn">生成 500 条测试笔迹</button>
        <button id="exp4-clear-web" class="p3-btn">清空网页批注</button>
        <button id="exp4-clear-db" class="p3-btn">清空 IndexedDB</button>
        <button id="exp4-export" class="p3-btn p3-btn-primary">导出实验 4 数据</button>
      </div>

      <div class="p3-controls-bar p3-url-bar">
        <strong>模拟 SPA 路由切换（刷新 F5 可恢复）：</strong>
        <button class="p3-btn" data-spa-url="?problem=1001">/problem=1001</button>
        <button class="p3-btn" data-spa-url="?problem=1002">/problem=1002</button>
        <button class="p3-btn" data-spa-url="?problem=1001#hint">/problem=1001#hint（应复用 1001）</button>
        <button class="p3-btn" data-spa-url="?problem=1001&tab=code">/problem=1001&amp;tab=code（独立键）</button>
        <label class="p3-toggle p3-lock-toggle">
          <input type="checkbox" id="exp4-lock-board">
          <span>锁定右侧白板（切 URL 不切白板）</span>
        </label>
      </div>

      <div class="p3-metrics-row">
        <div class="p3-metric p3-metric-wide"><span>当前规范化 urlKey</span><strong id="m4-urlkey">-</strong></div>
        <div class="p3-metric"><span>网页批注数</span><strong id="m4-web-count">0</strong></div>
        <div class="p3-metric"><span>白板笔迹数</span><strong id="m4-board-count">0</strong></div>
        <div class="p3-metric"><span>最近擦除耗时</span><strong id="m4-erase-ms">0 ms</strong></div>
        <div class="p3-metric"><span>白板归属键</span><strong id="m4-board-owner">-</strong></div>
      </div>

      <div class="p3-exp4-split">
        <div class="p3-exp4-web-pane" id="exp4-web-scroll">
          <div class="p3-exp4-web-inner" id="exp4-web-inner">
            <div id="exp4-article-host"></div>
          </div>
        </div>
        <div class="p3-exp4-board-pane">
          <div class="p3-board-bar">
            <strong>右侧模拟独立白板（同工具 / 独立持久键）</strong>
            <button id="exp4-clear-board" class="p3-btn p3-btn-sm">清空白板</button>
          </div>
          <canvas id="exp4-board-canvas" class="p3-exp4-board-canvas"></canvas>
        </div>
      </div>
    </div>
  `;

  const webScroll = rootEl.querySelector("#exp4-web-scroll");
  const webInner = rootEl.querySelector("#exp4-web-inner");
  const articleHost = rootEl.querySelector("#exp4-article-host");
  const boardCanvas = rootEl.querySelector("#exp4-board-canvas");
  const boardCtx = boardCanvas.getContext("2d");

  const blendSelect = rootEl.querySelector("#exp4-blend");
  const eraserRange = rootEl.querySelector("#exp4-eraser-r");
  const eraserVal = rootEl.querySelector("#exp4-eraser-r-val");
  const lockBoardChk = rootEl.querySelector("#exp4-lock-board");

  let currentTool = "pen"; // "pen" | "highlighter" | "eraser"
  let eraserRadius = Number(eraserRange.value);
  let lastEraseMs = 0;

  const storage = createIndexedDbStorage();
  const controller = createUrlStateController({
    storage,
    initialUrl: window.location.href
  });

  function renderArticleForCurrentUrl() {
    const params = new URLSearchParams(window.location.search);
    const problemId = params.get("problem") || "1001";
    const tab = params.get("tab") || "statement";
    articleHost.innerHTML = buildProblemArticleHtml(problemId, { longPage: false, tab });
  }

  renderArticleForCurrentUrl();

  const inputSurface = document.createElement("div");
  inputSurface.className = "p3-input-surface";
  inputSurface.style.touchAction = "none";
  webInner.appendChild(inputSurface);

  const webLayer = new SegmentedAnnotationLayer({
    contentEl: webInner,
    scrollEl: webScroll,
    bandHeight: 1024,
    showBandGuides: false,
    blendMode: blendSelect.value,
    onStatsChange: () => updateMetrics()
  });

  // Whiteboard drawing helpers
  let boardActiveStroke = null;
  let boardEraserPrev = null;

  function resizeBoardCanvas() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const rect = boardCanvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    boardCanvas.width = Math.round(w * dpr);
    boardCanvas.height = Math.round(h * dpr);
    redrawBoard();
  }

  function redrawBoard() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = boardCanvas.width / dpr;
    const h = boardCanvas.height / dpr;
    boardCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    boardCtx.fillStyle = "#f7f4ec";
    boardCtx.fillRect(0, 0, w, h);

    const snap = controller.getSnapshot();
    for (const s of snap.whiteboardStrokes) {
      renderStrokeToContext(boardCtx, s);
    }
    if (boardActiveStroke) {
      renderStrokeToContext(boardCtx, boardActiveStroke);
    }
  }

  function updateMetrics() {
    const snap = controller.getSnapshot();
    rootEl.querySelector("#m4-urlkey").textContent = snap.urlKey;
    rootEl.querySelector("#m4-web-count").textContent = String(webLayer.strokes.length);
    rootEl.querySelector("#m4-board-count").textContent = String(snap.whiteboardStrokes.length);
    rootEl.querySelector("#m4-erase-ms").textContent = `${lastEraseMs.toFixed(2)} ms`;
    rootEl.querySelector("#m4-board-owner").textContent = snap.whiteboardOwnerKey.replace(window.location.origin, "");
  }

  function makeStrokeConfig(pt) {
    if (currentTool === "highlighter") {
      return {
        id: `hl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: "highlighter",
        color: "#fde047",
        width: 22,
        alpha: 0.36,
        points: [pt]
      };
    }
    return {
      id: `pen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: "pen",
      color: "#dc2626",
      width: 3.2,
      alpha: 1,
      points: [pt]
    };
  }

  // Web annotation pointer handlers
  let webActiveStroke = null;
  let webEraserPrev = null;

  function toWebPoint(e) {
    const rect = webInner.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: typeof e.pressure === "number" && e.pressure > 0 ? e.pressure : 0.5
    };
  }

  inputSurface.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    inputSurface.setPointerCapture(e.pointerId);
    const pt = toWebPoint(e);
    if (currentTool === "eraser") {
      webEraserPrev = pt;
      const t0 = performance.now();
      const erased = webLayer.eraseBySegment(pt.x, pt.y, pt.x, pt.y, eraserRadius);
      lastEraseMs = performance.now() - t0;
      if (erased.length > 0) {
        controller.setWebStrokes(webLayer.strokes);
        controller.persistCurrent();
      }
      updateMetrics();
      return;
    }
    webActiveStroke = makeStrokeConfig(pt);
    webLayer.beginLiveStroke(webActiveStroke);
  });

  inputSurface.addEventListener("pointermove", (e) => {
    if (currentTool === "eraser" && webEraserPrev) {
      const pt = toWebPoint(e);
      const t0 = performance.now();
      const erased = webLayer.eraseBySegment(webEraserPrev.x, webEraserPrev.y, pt.x, pt.y, eraserRadius);
      lastEraseMs = performance.now() - t0;
      webEraserPrev = pt;
      if (erased.length > 0) {
        controller.setWebStrokes(webLayer.strokes);
        controller.persistCurrent();
      }
      updateMetrics();
      return;
    }
    if (!webActiveStroke) return;
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
    const list = coalesced.length > 0 ? coalesced : [e];
    for (const ce of list) {
      webActiveStroke.points.push(toWebPoint(ce));
    }
    webLayer.updateLiveStroke(webActiveStroke);
  });

  const finishWeb = () => {
    webEraserPrev = null;
    if (!webActiveStroke) return;
    webLayer.commitStroke(webActiveStroke);
    webActiveStroke = null;
    controller.setWebStrokes(webLayer.strokes);
    controller.persistCurrent();
    updateMetrics();
  };
  inputSurface.addEventListener("pointerup", finishWeb);
  inputSurface.addEventListener("pointercancel", () => {
    webActiveStroke = null;
    webEraserPrev = null;
    webLayer.clearLiveStroke();
  });
  inputSurface.addEventListener("contextmenu", (e) => e.preventDefault());

  // Whiteboard pointer handlers
  function toBoardPoint(e) {
    const rect = boardCanvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: typeof e.pressure === "number" && e.pressure > 0 ? e.pressure : 0.5
    };
  }

  boardCanvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    boardCanvas.setPointerCapture(e.pointerId);
    const pt = toBoardPoint(e);
    if (currentTool === "eraser") {
      boardEraserPrev = pt;
      eraseBoardSegment(pt.x, pt.y, pt.x, pt.y);
      return;
    }
    boardActiveStroke = makeStrokeConfig(pt);
    if (boardActiveStroke.tool === "pen") boardActiveStroke.color = "#1d4ed8";
    redrawBoard();
  });

  boardCanvas.addEventListener("pointermove", (e) => {
    if (currentTool === "eraser" && boardEraserPrev) {
      const pt = toBoardPoint(e);
      eraseBoardSegment(boardEraserPrev.x, boardEraserPrev.y, pt.x, pt.y);
      boardEraserPrev = pt;
      return;
    }
    if (!boardActiveStroke) return;
    boardActiveStroke.points.push(toBoardPoint(e));
    redrawBoard();
  });

  boardCanvas.addEventListener("pointerup", () => {
    boardEraserPrev = null;
    if (!boardActiveStroke) return;
    boardActiveStroke.bbox = computeStrokeBBox(boardActiveStroke.points, (boardActiveStroke.width || 4) * 0.6 + 2);
    const next = [...controller.getSnapshot().whiteboardStrokes, boardActiveStroke];
    boardActiveStroke = null;
    controller.setWhiteboardStrokes(next);
    controller.persistCurrent();
    redrawBoard();
    updateMetrics();
  });

  function eraseBoardSegment(x1, y1, x2, y2) {
    const snap = controller.getSnapshot();
    const t0 = performance.now();
    const hitIds = hitTestStrokesBySegment(snap.whiteboardStrokes, x1, y1, x2, y2, eraserRadius);
    lastEraseMs = performance.now() - t0;
    if (hitIds.length > 0) {
      const hitSet = new Set(hitIds);
      const remaining = snap.whiteboardStrokes.filter((s) => !hitSet.has(s.id));
      controller.setWhiteboardStrokes(remaining);
      controller.persistCurrent();
      redrawBoard();
    }
    updateMetrics();
  }

  // Tool switching UI
  const toolBtns = {
    pen: rootEl.querySelector("#exp4-tool-pen"),
    highlighter: rootEl.querySelector("#exp4-tool-hl"),
    eraser: rootEl.querySelector("#exp4-tool-eraser")
  };

  function setTool(nextTool) {
    currentTool = nextTool;
    for (const [k, btn] of Object.entries(toolBtns)) {
      btn.classList.toggle("p3-btn-active", k === nextTool);
    }
  }

  toolBtns.pen.addEventListener("click", () => setTool("pen"));
  toolBtns.highlighter.addEventListener("click", () => setTool("highlighter"));
  toolBtns.eraser.addEventListener("click", () => setTool("eraser"));

  blendSelect.addEventListener("change", () => {
    webLayer.applyBlendMode(blendSelect.value);
  });

  eraserRange.addEventListener("input", () => {
    eraserRadius = Number(eraserRange.value);
    eraserVal.textContent = `${eraserRadius}px`;
  });

  lockBoardChk.addEventListener("change", () => {
    controller.setWhiteboardLocked(lockBoardChk.checked);
    updateMetrics();
  });

  // SPA URL watcher
  const watcher = createSpaUrlWatcher(async ({ url, keyChanged }) => {
    renderArticleForCurrentUrl();
    if (!keyChanged) {
      updateMetrics();
      return;
    }
    const { snapshot } = await controller.switchUrl(url);
    webLayer.setStrokes(snapshot.webStrokes);
    redrawBoard();
    updateMetrics();
  });

  rootEl.querySelectorAll("[data-spa-url]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = `${window.location.pathname}${btn.dataset.spaUrl}`;
      window.history.pushState({ p3: true }, "", target);
    });
  });

  rootEl.querySelector("#exp4-gen-500").addEventListener("click", () => {
    const w = Math.max(300, webInner.clientWidth - 60);
    const h = Math.max(600, webInner.scrollHeight - 60);
    const batch = [];
    for (let i = 0; i < 500; i++) {
      const sx = 30 + ((i * 73) % w);
      const sy = 30 + ((i * 41) % h);
      const pts = [
        { x: sx, y: sy, pressure: 0.5 },
        { x: sx + 45, y: sy + ((i % 2 === 0 ? 1 : -1) * 14), pressure: 0.6 },
        { x: sx + 90, y: sy, pressure: 0.5 }
      ];
      batch.push({
        id: `stress_${Date.now()}_${i}`,
        tool: i % 5 === 0 ? "highlighter" : "pen",
        color: i % 5 === 0 ? "#fde047" : "#ef4444",
        width: i % 5 === 0 ? 16 : 2.5,
        alpha: i % 5 === 0 ? 0.34 : 1,
        points: pts,
        bbox: computeStrokeBBox(pts, 10)
      });
    }
    webLayer.setStrokes([...webLayer.strokes, ...batch]);
    controller.setWebStrokes(webLayer.strokes);
    controller.persistCurrent();
    updateMetrics();
  });

  rootEl.querySelector("#exp4-clear-web").addEventListener("click", () => {
    webLayer.clearAll();
    controller.setWebStrokes([]);
    controller.persistCurrent();
    updateMetrics();
  });

  rootEl.querySelector("#exp4-clear-board").addEventListener("click", () => {
    controller.setWhiteboardStrokes([]);
    controller.persistCurrent();
    redrawBoard();
    updateMetrics();
  });

  rootEl.querySelector("#exp4-clear-db").addEventListener("click", async () => {
    await storage.clearAll();
    webLayer.clearAll();
    controller.setWebStrokes([]);
    controller.setWhiteboardStrokes([]);
    redrawBoard();
    updateMetrics();
  });

  rootEl.querySelector("#exp4-export").addEventListener("click", async () => {
    const pages = await storage.listPages();
    downloadJson("p3-exp4-tools-url-persistence.json", {
      exportedAt: new Date().toISOString(),
      currentState: controller.getSnapshot(),
      lastEraseMs,
      storedPageKeys: pages.map((p) => ({
        urlKey: p.urlKey,
        webStrokes: p.webStrokes?.length || 0,
        whiteboardStrokes: p.whiteboardStrokes?.length || 0
      }))
    });
  });

  const ro = new ResizeObserver(() => resizeBoardCanvas());
  ro.observe(boardCanvas);

  // Initial load from IndexedDB
  const readyPromise = controller.loadCurrent().then((snap) => {
    webLayer.setStrokes(snap.webStrokes);
    resizeBoardCanvas();
    updateMetrics();
    return snap;
  });

  return {
    readyPromise,
    webLayer,
    controller,
    setTool,
    destroy: () => {
      watcher.dispose();
      ro.disconnect();
      webLayer.destroy();
    }
  };
}
