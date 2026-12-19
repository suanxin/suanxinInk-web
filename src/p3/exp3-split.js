// SPDX-License-Identifier: Apache-2.0

import { renderStrokeToContext } from "./band-model.js";
import { buildProblemArticleHtml } from "./mock-content.js";
import { downloadJson } from "./exp1-input.js";

/**
 * Experiment 3: Compare two webpage annotation alignment strategies when
 * split-screen width changes via dragging divider or toggling whiteboard.
 * - Strategy A: Locked reading width (content stays fixed width; container scrolls horizontally or scales)
 * - Strategy B: Free reflow + DOM block anchor vertical tracking
 */
export function mountExp3Split(rootEl) {
  rootEl.innerHTML = `
    <div class="p3-panel-grid">
      <div class="p3-controls-bar">
        <label class="p3-toggle">
          <span>对齐策略:</span>
          <select id="exp3-strategy">
            <option value="locked" selected>策略 A：锁定内容阅读宽度（推荐）</option>
            <option value="reflow-anchor">策略 B：允许自由重排 + 段落锚点跟随</option>
          </select>
        </label>
        <label class="p3-toggle" id="exp3-lock-width-wrap">
          <span>锁定宽度:</span>
          <select id="exp3-lock-width">
            <option value="760" selected>760 px</option>
            <option value="840">840 px</option>
          </select>
        </label>
        <button id="exp3-preset-50" class="p3-btn">50 / 50</button>
        <button id="exp3-preset-70" class="p3-btn">70 / 30</button>
        <button id="exp3-preset-100" class="p3-btn">100 / 0（收起白板）</button>
        <button id="exp3-swap" class="p3-btn">左右互换</button>
        <button id="exp3-demo-marks" class="p3-btn">一键生成对照圈画</button>
        <button id="exp3-clear" class="p3-btn">清空</button>
        <button id="exp3-export" class="p3-btn p3-btn-primary">导出对比数据</button>
      </div>

      <div class="p3-metrics-row">
        <div class="p3-metric"><span>网页容器可视宽</span><strong id="m3-pane-w">0 px</strong></div>
        <div class="p3-metric"><span>内容实际排版宽</span><strong id="m3-content-w">0 px</strong></div>
        <div class="p3-metric"><span>最大锚点垂直偏移</span><strong id="m3-max-dy">0 px</strong></div>
        <div class="p3-metric"><span>最大锚点水平/换行变形</span><strong id="m3-reflow">0 行</strong></div>
        <div class="p3-metric"><span>已标注笔迹数</span><strong id="m3-strokes">0</strong></div>
      </div>

      <div class="p3-split-shell" id="exp3-split-shell">
        <div class="p3-split-web" id="exp3-web-pane">
          <div class="p3-split-web-inner" id="exp3-web-inner">
            ${buildProblemArticleHtml("1001", { longPage: false })}
            <canvas id="exp3-canvas" class="p3-exp3-canvas"></canvas>
          </div>
        </div>
        <div class="p3-split-divider" id="exp3-divider" title="左右拖拽调整分屏宽度"></div>
        <div class="p3-split-board" id="exp3-board-pane">
          <div class="p3-board-placeholder">
            <h3>独立无限白板区（分屏占位）</h3>
            <p>拖拽中间分割条或点击上方 <strong>50/50 · 70/30 · 100/0 · 左右互换</strong>，观察左侧网页题面与圈画批注在不同策略下的对齐表现。</p>
          </div>
        </div>
      </div>
    </div>
  `;

  const shell = rootEl.querySelector("#exp3-split-shell");
  const webPane = rootEl.querySelector("#exp3-web-pane");
  const webInner = rootEl.querySelector("#exp3-web-inner");
  const divider = rootEl.querySelector("#exp3-divider");
  const boardPane = rootEl.querySelector("#exp3-board-pane");
  const canvas = rootEl.querySelector("#exp3-canvas");
  const ctx = canvas.getContext("2d");

  const strategySelect = rootEl.querySelector("#exp3-strategy");
  const lockWidthSelect = rootEl.querySelector("#exp3-lock-width");
  const lockWidthWrap = rootEl.querySelector("#exp3-lock-width-wrap");

  let webRatio = 0.55;
  let swapped = false;
  let activeStroke = null;
  const strokes = []; // { id, tool, color, width, points, anchorId, anchorOriginTop, anchorOriginHeight, anchorOriginWidth }

  function applySplitLayout() {
    shell.style.flexDirection = swapped ? "row-reverse" : "row";
    if (webRatio >= 0.99) {
      webPane.style.flex = "1 1 100%";
      boardPane.style.display = "none";
      divider.style.display = "none";
    } else {
      boardPane.style.display = "flex";
      divider.style.display = "block";
      webPane.style.flex = `0 0 ${(webRatio * 100).toFixed(2)}%`;
      boardPane.style.flex = `1 1 ${((1 - webRatio) * 100).toFixed(2)}%`;
    }
    applyStrategyLayout();
  }

  function applyStrategyLayout() {
    const isLocked = strategySelect.value === "locked";
    lockWidthWrap.style.display = isLocked ? "inline-flex" : "none";
    if (isLocked) {
      const w = Number(lockWidthSelect.value);
      webInner.style.width = `${w}px`;
      webInner.style.minWidth = `${w}px`;
      webInner.style.maxWidth = `${w}px`;
    } else {
      webInner.style.width = "100%";
      webInner.style.minWidth = "0";
      webInner.style.maxWidth = "none";
    }
    syncCanvasAndRedraw();
  }

  function findAnchorElement(y) {
    const innerRect = webInner.getBoundingClientRect();
    const candidates = webInner.querySelectorAll("[data-anchor-id]");
    let best = null;
    let bestDist = Infinity;
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      const top = r.top - innerRect.top;
      const bottom = r.bottom - innerRect.top;
      const dist = y >= top && y <= bottom ? 0 : Math.min(Math.abs(y - top), Math.abs(y - bottom));
      if (dist < bestDist) {
        bestDist = dist;
        best = {
          id: el.dataset.anchorId,
          top,
          height: r.height,
          width: r.width
        };
      }
    }
    return best;
  }

  function syncCanvasAndRedraw() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.ceil(webInner.scrollWidth));
    const h = Math.max(1, Math.ceil(webInner.scrollHeight));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const innerRect = webInner.getBoundingClientRect();
    let maxDy = 0;
    let maxHeightDeltaRatio = 0;

    for (const s of strokes) {
      let dy = 0;
      if (strategySelect.value === "reflow-anchor" && s.anchorId) {
        const el = webInner.querySelector(`[data-anchor-id="${s.anchorId}"]`);
        if (el) {
          const r = el.getBoundingClientRect();
          const curTop = r.top - innerRect.top;
          dy = curTop - s.anchorOriginTop;
          if (Math.abs(dy) > maxDy) maxDy = Math.abs(dy);
          const heightDelta = Math.abs(r.height - s.anchorOriginHeight);
          const approxLines = Math.round(heightDelta / 24);
          if (approxLines > maxHeightDeltaRatio) maxHeightDeltaRatio = approxLines;
        }
      }
      renderStrokeToContext(ctx, s, { offsetY: -dy });
    }
    if (activeStroke) {
      renderStrokeToContext(ctx, activeStroke);
    }

    rootEl.querySelector("#m3-pane-w").textContent = `${Math.round(webPane.clientWidth)} px`;
    rootEl.querySelector("#m3-content-w").textContent = `${Math.round(webInner.clientWidth)} px`;
    rootEl.querySelector("#m3-max-dy").textContent = `${Math.round(maxDy)} px`;
    rootEl.querySelector("#m3-reflow").textContent = `${maxHeightDeltaRatio} 行`;
    rootEl.querySelector("#m3-strokes").textContent = String(strokes.length);
  }

  function getPoint(e) {
    const rect = webInner.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: typeof e.pressure === "number" && e.pressure > 0 ? e.pressure : 0.5
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    const anchor = findAnchorElement(pt.y);
    activeStroke = {
      id: `s3_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: "pen",
      color: "#dc2626",
      width: 3,
      points: [pt],
      anchorId: anchor?.id || null,
      anchorOriginTop: anchor?.top ?? 0,
      anchorOriginHeight: anchor?.height ?? 0,
      anchorOriginWidth: anchor?.width ?? 0
    };
    syncCanvasAndRedraw();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!activeStroke) return;
    activeStroke.points.push(getPoint(e));
    syncCanvasAndRedraw();
  });

  canvas.addEventListener("pointerup", () => {
    if (!activeStroke) return;
    strokes.push(activeStroke);
    activeStroke = null;
    syncCanvasAndRedraw();
  });

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // Divider dragging
  let dragging = false;
  divider.addEventListener("pointerdown", (e) => {
    dragging = true;
    divider.setPointerCapture(e.pointerId);
  });
  divider.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = shell.getBoundingClientRect();
    const rawRatio = swapped
      ? (rect.right - e.clientX) / rect.width
      : (e.clientX - rect.left) / rect.width;
    webRatio = Math.max(0.25, Math.min(0.85, rawRatio));
    applySplitLayout();
  });
  divider.addEventListener("pointerup", () => {
    dragging = false;
  });

  strategySelect.addEventListener("change", applyStrategyLayout);
  lockWidthSelect.addEventListener("change", applyStrategyLayout);
  rootEl.querySelector("#exp3-preset-50").addEventListener("click", () => { webRatio = 0.5; applySplitLayout(); });
  rootEl.querySelector("#exp3-preset-70").addEventListener("click", () => { webRatio = 0.7; applySplitLayout(); });
  rootEl.querySelector("#exp3-preset-100").addEventListener("click", () => { webRatio = 1.0; applySplitLayout(); });
  rootEl.querySelector("#exp3-swap").addEventListener("click", () => { swapped = !swapped; applySplitLayout(); });

  rootEl.querySelector("#exp3-demo-marks").addEventListener("click", () => {
    const innerRect = webInner.getBoundingClientRect();
    const targets = ["p-desc-1", "p-desc-2", "code-1"];
    for (const id of targets) {
      const el = webInner.querySelector(`[data-anchor-id="${id}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const top = r.top - innerRect.top;
      const left = r.left - innerRect.left;
      const yLine = top + Math.min(28, r.height * 0.5);
      const pts = [];
      const xStart = left + 20;
      const xEnd = Math.min(left + r.width - 20, left + 360);
      for (let i = 0; i <= 16; i++) {
        pts.push({ x: xStart + ((xEnd - xStart) * i) / 16, y: yLine + Math.sin(i * 0.4) * 3, pressure: 0.6 });
      }
      strokes.push({
        id: `demo_${id}_${Date.now()}`,
        tool: id === "code-1" ? "highlighter" : "pen",
        color: id === "code-1" ? "#fde047" : "#ef4444",
        width: id === "code-1" ? 18 : 3,
        alpha: id === "code-1" ? 0.36 : 1,
        points: pts,
        anchorId: id,
        anchorOriginTop: top,
        anchorOriginHeight: r.height,
        anchorOriginWidth: r.width
      });
    }
    syncCanvasAndRedraw();
  });

  rootEl.querySelector("#exp3-clear").addEventListener("click", () => {
    strokes.length = 0;
    syncCanvasAndRedraw();
  });

  rootEl.querySelector("#exp3-export").addEventListener("click", () => {
    downloadJson("p3-exp3-split-alignment.json", {
      exportedAt: new Date().toISOString(),
      strategy: strategySelect.value,
      lockWidth: Number(lockWidthSelect.value),
      webRatio,
      swapped,
      paneWidth: webPane.clientWidth,
      contentWidth: webInner.clientWidth,
      strokeCount: strokes.length
    });
  });

  const ro = new ResizeObserver(() => syncCanvasAndRedraw());
  ro.observe(webPane);
  applySplitLayout();

  return {
    getMetrics: () => ({
      strategy: strategySelect.value,
      paneWidth: Math.round(webPane.clientWidth),
      contentWidth: Math.round(webInner.clientWidth),
      maxDy: rootEl.querySelector("#m3-max-dy").textContent,
      reflowLines: rootEl.querySelector("#m3-reflow").textContent,
      strokeCount: strokes.length
    }),
    destroy: () => ro.disconnect()
  };
}
