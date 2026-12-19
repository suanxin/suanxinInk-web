// SPDX-License-Identifier: Apache-2.0

import { renderStrokeToContext } from "./band-model.js";

export function mountExp1Input(rootEl) {
  rootEl.innerHTML = `
    <div class="p3-panel-grid">
      <div class="p3-controls-bar">
        <label class="p3-toggle">
          <span>touch-action:</span>
          <select id="exp1-touch-action">
            <option value="none" selected>none（推荐：禁系统手势）</option>
            <option value="pan-y">pan-y（允许纵向触控滚动）</option>
          </select>
        </label>
        <label class="p3-toggle">
          <input type="checkbox" id="exp1-block-context" checked>
          <span>拦截 contextmenu（长按右键圆环）</span>
        </label>
        <label class="p3-toggle">
          <input type="checkbox" id="exp1-block-select" checked>
          <span>拦截 selectstart（防误选文本）</span>
        </label>
        <label class="p3-toggle">
          <span>交互模式:</span>
          <select id="exp1-mode">
            <option value="write" selected>书写态（画布接管笔，滚轮穿透滚动）</option>
            <option value="browse">浏览穿透态（pointer-events: none）</option>
          </select>
        </label>
        <button id="exp1-clear" class="p3-btn">清空画布与日志</button>
        <button id="exp1-export" class="p3-btn p3-btn-primary">导出诊断 JSON</button>
      </div>

      <div class="p3-metrics-row" id="exp1-metrics">
        <div class="p3-metric"><span>pointerType</span><strong id="m1-type">-</strong></div>
        <div class="p3-metric"><span>采样率 (Hz)</span><strong id="m1-hz">0</strong></div>
        <div class="p3-metric"><span>Coalesced 均值</span><strong id="m1-coalesced">0</strong></div>
        <div class="p3-metric"><span>当前压感</span><strong id="m1-pressure">0.00</strong></div>
        <div class="p3-metric"><span>button / buttons</span><strong id="m1-buttons">-</strong></div>
        <div class="p3-metric"><span>侧键/右键事件</span><strong id="m1-side">0</strong></div>
        <div class="p3-metric"><span>pointercancel</span><strong id="m1-cancel">0</strong></div>
        <div class="p3-metric"><span>wheel 事件</span><strong id="m1-wheel">0</strong></div>
      </div>

      <div class="p3-exp1-stage">
        <div class="p3-exp1-canvas-shell" id="exp1-scroll-wrap">
          <div class="p3-exp1-underlay">
            <h3>底层模拟可滚动网页（测试：书写态下用普通鼠标滚轮直接滚动）</h3>
            <p>请在上方直接用 <strong>GAOMON M6 数位笔</strong> 书写、测试压感轻重、测试数位笔两个侧键（悬停按下 / 贴板按下），然后随时用普通鼠标滚轮滚动本区域。</p>
            <p>如果开启“浏览穿透态”，点击和选中此处文字应完全正常；切换回“书写态”后，落笔应立即出墨，不应触发 Chrome 文本选中或 Windows Ink 长按右键圆环。</p>
            <div class="p3-exp1-spacer">向下滚动测试区 A（滚轮事件计数器应实时递增）</div>
            <div class="p3-exp1-spacer">向下滚动测试区 B（验证书写态下滚轮不卡死）</div>
            <div class="p3-exp1-spacer">向下滚动测试区 C（底部边界）</div>
          </div>
          <canvas id="exp1-canvas" class="p3-exp1-canvas"></canvas>
        </div>

        <aside class="p3-log-panel">
          <div class="p3-log-header">
            <strong>实时事件流（最近 120 条）</strong>
            <span id="exp1-log-count">0 条</span>
          </div>
          <div class="p3-log-list" id="exp1-log-list"></div>
        </aside>
      </div>
    </div>
  `;

  const scrollWrap = rootEl.querySelector("#exp1-scroll-wrap");
  const canvas = rootEl.querySelector("#exp1-canvas");
  const ctx = canvas.getContext("2d");
  const touchSelect = rootEl.querySelector("#exp1-touch-action");
  const blockContextChk = rootEl.querySelector("#exp1-block-context");
  const blockSelectChk = rootEl.querySelector("#exp1-block-select");
  const modeSelect = rootEl.querySelector("#exp1-mode");
  const logList = rootEl.querySelector("#exp1-log-list");
  const logCount = rootEl.querySelector("#exp1-log-count");

  const state = {
    strokes: [],
    activeStroke: null,
    events: [],
    counts: {
      total: 0,
      pointercancel: 0,
      contextmenu: 0,
      selectstart: 0,
      wheel: 0,
      sideOrRight: 0,
      coalescedSum: 0,
      moveEvents: 0
    },
    recentMoveTs: [],
    hasRawUpdate: "onpointerrawupdate" in window
  };

  function resizeCanvas() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, scrollWrap.clientWidth);
    const h = Math.max(1, scrollWrap.scrollHeight);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redrawAll();
  }

  function redrawAll() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    for (const s of state.strokes) {
      renderStrokeToContext(ctx, s);
    }
    if (state.activeStroke) {
      renderStrokeToContext(ctx, state.activeStroke);
    }
  }

  function updateTouchAction() {
    canvas.style.touchAction = touchSelect.value;
  }

  function updateMode() {
    const isBrowse = modeSelect.value === "browse";
    canvas.style.pointerEvents = isBrowse ? "none" : "auto";
  }

  function recordEvent(type, e, extra = {}) {
    const now = performance.now();
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents().length : 0;
    const entry = {
      t: Number(now.toFixed(2)),
      type,
      pointerType: e.pointerType || "-",
      pointerId: e.pointerId ?? -1,
      isPrimary: e.isPrimary ?? null,
      button: e.button ?? null,
      buttons: e.buttons ?? null,
      pressure: typeof e.pressure === "number" ? Number(e.pressure.toFixed(3)) : null,
      tiltX: e.tiltX ?? null,
      tiltY: e.tiltY ?? null,
      coalesced,
      ...extra
    };
    state.counts.total += 1;
    state.events.push(entry);
    if (state.events.length > 5000) state.events.shift();

    if (type === "pointermove" || type === "pointerrawupdate") {
      state.counts.moveEvents += 1;
      state.counts.coalescedSum += Math.max(1, coalesced);
      state.recentMoveTs.push(now);
      while (state.recentMoveTs.length > 0 && now - state.recentMoveTs[0] > 1000) {
        state.recentMoveTs.shift();
      }
    }
    if (type === "pointercancel") state.counts.pointercancel += 1;
    if (type === "contextmenu") state.counts.contextmenu += 1;
    if (type === "selectstart") state.counts.selectstart += 1;
    if (type === "wheel") state.counts.wheel += 1;
    if (
      (type === "pointerdown" || type === "pointermove") &&
      (e.button === 2 || (typeof e.buttons === "number" && (e.buttons & 2) !== 0) || e.button === 5)
    ) {
      state.counts.sideOrRight += 1;
    }

    renderMetrics(entry);
    appendLogRow(entry);
  }

  function renderMetrics(entry) {
    rootEl.querySelector("#m1-type").textContent = entry.pointerType;
    rootEl.querySelector("#m1-hz").textContent = String(state.recentMoveTs.length);
    const avgCoal = state.counts.moveEvents > 0
      ? (state.counts.coalescedSum / state.counts.moveEvents).toFixed(2)
      : "0";
    rootEl.querySelector("#m1-coalesced").textContent = avgCoal;
    rootEl.querySelector("#m1-pressure").textContent = entry.pressure != null ? entry.pressure.toFixed(3) : "-";
    rootEl.querySelector("#m1-buttons").textContent = `${entry.button ?? "-"} / ${entry.buttons ?? "-"}`;
    rootEl.querySelector("#m1-side").textContent = String(state.counts.sideOrRight);
    rootEl.querySelector("#m1-cancel").textContent = String(state.counts.pointercancel);
    rootEl.querySelector("#m1-wheel").textContent = String(state.counts.wheel);
  }

  function appendLogRow(entry) {
    const row = document.createElement("div");
    row.className = `p3-log-row ${entry.type === "pointercancel" || entry.type === "contextmenu" ? "p3-log-warn" : ""}`;
    row.textContent = `[${entry.t}ms] ${entry.type} type=${entry.pointerType} btn=${entry.button}/${entry.buttons} p=${entry.pressure ?? "-"} coal=${entry.coalesced}`;
    logList.prepend(row);
    while (logList.children.length > 120) {
      logList.lastElementChild.remove();
    }
    logCount.textContent = `${state.counts.total} 条`;
  }

  function getPointFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: typeof e.pressure === "number" && e.pressure > 0 ? e.pressure : 0.5
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    recordEvent("pointerdown", e);
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    state.activeStroke = {
      id: `s1_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: "pen",
      color: e.pointerType === "pen" ? "#2563eb" : "#dc2626",
      width: 3.5,
      points: [getPointFromEvent(e)]
    };
    redrawAll();
  });

  const handleMove = (e, eventName) => {
    recordEvent(eventName, e);
    if (!state.activeStroke) return;
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
    const list = coalesced.length > 0 ? coalesced : [e];
    for (const ce of list) {
      state.activeStroke.points.push(getPointFromEvent(ce));
    }
    redrawAll();
  };

  canvas.addEventListener("pointermove", (e) => handleMove(e, "pointermove"));
  if (state.hasRawUpdate) {
    canvas.addEventListener("pointerrawupdate", (e) => recordEvent("pointerrawupdate", e));
  }

  canvas.addEventListener("pointerup", (e) => {
    recordEvent("pointerup", e);
    if (!state.activeStroke) return;
    state.strokes.push(state.activeStroke);
    state.activeStroke = null;
    redrawAll();
  });

  canvas.addEventListener("pointercancel", (e) => {
    recordEvent("pointercancel", e);
    state.activeStroke = null;
  });

  scrollWrap.addEventListener("wheel", (e) => {
    recordEvent("wheel", e, { deltaY: Math.round(e.deltaY) });
  }, { passive: true });

  scrollWrap.addEventListener("contextmenu", (e) => {
    recordEvent("contextmenu", e);
    if (blockContextChk.checked) e.preventDefault();
  });

  scrollWrap.addEventListener("selectstart", (e) => {
    recordEvent("selectstart", e);
    if (blockSelectChk.checked && modeSelect.value === "write") e.preventDefault();
  });

  touchSelect.addEventListener("change", updateTouchAction);
  modeSelect.addEventListener("change", updateMode);

  rootEl.querySelector("#exp1-clear").addEventListener("click", () => {
    state.strokes = [];
    state.activeStroke = null;
    state.events = [];
    state.counts = {
      total: 0,
      pointercancel: 0,
      contextmenu: 0,
      selectstart: 0,
      wheel: 0,
      sideOrRight: 0,
      coalescedSum: 0,
      moveEvents: 0
    };
    state.recentMoveTs = [];
    logList.innerHTML = "";
    logCount.textContent = "0 条";
    redrawAll();
  });

  rootEl.querySelector("#exp1-export").addEventListener("click", () => {
    downloadJson("p3-exp1-input-diagnostics.json", {
      exportedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      dpr: window.devicePixelRatio || 1,
      hasRawUpdate: state.hasRawUpdate,
      settings: {
        touchAction: touchSelect.value,
        blockContext: blockContextChk.checked,
        blockSelect: blockSelectChk.checked,
        mode: modeSelect.value
      },
      counts: state.counts,
      strokeCount: state.strokes.length,
      eventsSample: state.events.slice(-500)
    });
  });

  updateTouchAction();
  updateMode();
  resizeCanvas();

  const ro = new ResizeObserver(() => resizeCanvas());
  ro.observe(scrollWrap);

  return {
    getState: () => ({ counts: { ...state.counts }, strokeCount: state.strokes.length }),
    destroy: () => ro.disconnect()
  };
}

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
