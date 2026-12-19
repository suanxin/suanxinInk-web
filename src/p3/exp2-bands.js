// SPDX-License-Identifier: Apache-2.0

import { SegmentedAnnotationLayer } from "./band-layer.js";
import { buildProblemArticleHtml } from "./mock-content.js";
import { downloadJson } from "./exp1-input.js";

export function mountExp2Bands(rootEl) {
  rootEl.innerHTML = `
    <div class="p3-panel-grid">
      <div class="p3-controls-bar">
        <label class="p3-toggle">
          <span>条带高度 (Band):</span>
          <select id="exp2-band-height">
            <option value="1024" selected>1024 px（默认）</option>
            <option value="1536">1536 px</option>
            <option value="2048">2048 px</option>
          </select>
        </label>
        <label class="p3-toggle">
          <input type="checkbox" id="exp2-show-guides" checked>
          <span>显示条带接缝辅助线</span>
        </label>
        <label class="p3-toggle">
          <span>模式:</span>
          <select id="exp2-mode">
            <option value="write" selected>书写批注（滚轮可正常滚动）</option>
            <option value="browse">仅浏览</option>
          </select>
        </label>
        <button id="exp2-jump-seam" class="p3-btn">滚到 Band #0/#1 接缝</button>
        <button id="exp2-clear" class="p3-btn">清空批注</button>
        <button id="exp2-export" class="p3-btn p3-btn-primary">导出实验 2 数据</button>
      </div>

      <div class="p3-metrics-row">
        <div class="p3-metric"><span>页面总高度</span><strong id="m2-height">0 px</strong></div>
        <div class="p3-metric"><span>活跃条带 / 总条带</span><strong id="m2-bands">0 / 0</strong></div>
        <div class="p3-metric"><span>估算显存 (分段)</span><strong id="m2-vram">0 MB</strong></div>
        <div class="p3-metric"><span>整页单画布显存对比</span><strong id="m2-full-vram">0 MB</strong></div>
        <div class="p3-metric"><span>scroll 触发重绘次数</span><strong id="m2-scroll-redraw">0</strong></div>
        <div class="p3-metric"><span>滚动实时 FPS</span><strong id="m2-fps">-</strong></div>
        <div class="p3-metric"><span>滚动长帧 (&gt;24ms)</span><strong id="m2-long">0</strong></div>
      </div>

      <div class="p3-scroll-viewport" id="exp2-scroll">
        <div class="p3-long-page-content" id="exp2-content">
          ${buildProblemArticleHtml("1001", { longPage: true })}
        </div>
      </div>
    </div>
  `;

  const scrollEl = rootEl.querySelector("#exp2-scroll");
  const contentEl = rootEl.querySelector("#exp2-content");
  const bandHeightSelect = rootEl.querySelector("#exp2-band-height");
  const showGuidesChk = rootEl.querySelector("#exp2-show-guides");
  const modeSelect = rootEl.querySelector("#exp2-mode");

  // Capture layer positioned over full contentEl for pen drawing while letting wheel scroll natively
  const inputSurface = document.createElement("div");
  inputSurface.className = "p3-input-surface";
  inputSurface.style.touchAction = "none";
  contentEl.appendChild(inputSurface);

  const layer = new SegmentedAnnotationLayer({
    contentEl,
    scrollEl,
    bandHeight: Number(bandHeightSelect.value),
    showBandGuides: showGuidesChk.checked,
    onStatsChange: updateStatsUI
  });

  let activeStroke = null;
  let scrollRafId = null;
  let scrollMonitoring = false;
  let lastFrameTs = 0;
  let scrollFrameCount = 0;
  let scrollLongFrames = 0;
  let scrollFps = 0;
  let scrollStopTimer = null;

  function updateStatsUI(stats) {
    rootEl.querySelector("#m2-height").textContent = `${stats.pageHeight} px`;
    rootEl.querySelector("#m2-bands").textContent = `${stats.activeBands} / ${stats.totalBands}`;
    rootEl.querySelector("#m2-vram").textContent = `${stats.estimatedVramMB} MB`;
    rootEl.querySelector("#m2-full-vram").textContent = `${stats.fullPageVramMB} MB`;
    rootEl.querySelector("#m2-scroll-redraw").textContent = String(stats.scrollRedrawCount);
  }

  function toContentPoint(e) {
    const rect = contentEl.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: typeof e.pressure === "number" && e.pressure > 0 ? e.pressure : 0.5
    };
  }

  inputSurface.addEventListener("pointerdown", (e) => {
    if (modeSelect.value !== "write" || e.button !== 0) return;
    inputSurface.setPointerCapture(e.pointerId);
    activeStroke = {
      id: `b2_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: "pen",
      color: "#dc2626",
      width: 3.5,
      points: [toContentPoint(e)]
    };
    layer.beginLiveStroke(activeStroke);
  });

  inputSurface.addEventListener("pointermove", (e) => {
    if (!activeStroke) return;
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
    const list = coalesced.length > 0 ? coalesced : [e];
    for (const ce of list) {
      activeStroke.points.push(toContentPoint(ce));
    }
    layer.updateLiveStroke(activeStroke);
  });

  const finishStroke = () => {
    if (!activeStroke) return;
    layer.commitStroke(activeStroke);
    activeStroke = null;
  };
  inputSurface.addEventListener("pointerup", finishStroke);
  inputSurface.addEventListener("pointercancel", () => {
    activeStroke = null;
    layer.clearLiveStroke();
  });
  inputSurface.addEventListener("contextmenu", (e) => e.preventDefault());

  function tickScrollPerf(ts) {
    if (!scrollMonitoring) return;
    if (lastFrameTs > 0) {
      const dt = ts - lastFrameTs;
      scrollFrameCount += 1;
      if (dt > 24) scrollLongFrames += 1;
      scrollFps = Math.round(1000 / Math.max(1, dt));
      rootEl.querySelector("#m2-fps").textContent = String(scrollFps);
      rootEl.querySelector("#m2-long").textContent = String(scrollLongFrames);
    }
    lastFrameTs = ts;
    scrollRafId = requestAnimationFrame(tickScrollPerf);
  }

  scrollEl.addEventListener("scroll", () => {
    // Intentionally ZERO canvas redraw here — native compositor handles band canvases!
    if (!scrollMonitoring) {
      scrollMonitoring = true;
      lastFrameTs = 0;
      scrollRafId = requestAnimationFrame(tickScrollPerf);
    }
    clearTimeout(scrollStopTimer);
    scrollStopTimer = setTimeout(() => {
      scrollMonitoring = false;
      if (scrollRafId) cancelAnimationFrame(scrollRafId);
    }, 250);
  }, { passive: true });

  bandHeightSelect.addEventListener("change", () => {
    layer.setBandHeight(Number(bandHeightSelect.value));
  });

  showGuidesChk.addEventListener("change", () => {
    layer.setShowBandGuides(showGuidesChk.checked);
  });

  modeSelect.addEventListener("change", () => {
    inputSurface.style.pointerEvents = modeSelect.value === "write" ? "auto" : "none";
  });

  rootEl.querySelector("#exp2-jump-seam").addEventListener("click", () => {
    const seamY = Math.max(0, layer.bandHeight - 240);
    scrollEl.scrollTo({ top: seamY, behavior: "smooth" });
  });

  rootEl.querySelector("#exp2-clear").addEventListener("click", () => {
    layer.clearAll();
  });

  rootEl.querySelector("#exp2-export").addEventListener("click", () => {
    downloadJson("p3-exp2-segmented-bands.json", {
      exportedAt: new Date().toISOString(),
      stats: layer.getStats(),
      scrollPerf: {
        scrollFrameCount,
        scrollLongFrames,
        lastFps: scrollFps
      }
    });
  });

  layer.emitStats();

  return {
    layer,
    getStats: () => layer.getStats(),
    destroy: () => {
      scrollMonitoring = false;
      if (scrollRafId) cancelAnimationFrame(scrollRafId);
      layer.destroy();
    }
  };
}
