// SPDX-License-Identifier: Apache-2.0

/**
 * Lightweight OBS live-streaming performance & stability HUD.
 * Hidden by default with zero rAF overhead when closed.
 */
export class ObsPerfHud {
  constructor(options) {
    this.getMetrics = options.getMetrics || (() => ({}));
    this.visible = false;
    this.rafId = null;
    this.frames = 0;
    this.lastSampleTs = 0;
    this.fps = 0;

    this.hostEl = document.createElement("div");
    this.hostEl.className = "suanxin-ink-perf-hud";
    this.hostEl.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483001;display:none;pointer-events:none;";

    this.shadow = this.hostEl.attachShadow({ mode: "open" });
    this.shadow.innerHTML = `
      <style>
        :host { all: initial; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
        .card {
          background: rgba(15, 23, 42, 0.88); color: #e2e8f0;
          border: 1px solid rgba(56, 189, 248, 0.45); border-radius: 10px;
          padding: 8px 11px; font-size: 11px; line-height: 1.55;
          box-shadow: 0 8px 20px rgba(0,0,0,0.25); min-width: 190px;
        }
        .title { color: #38bdf8; font-weight: 700; margin-bottom: 4px; }
        .row { display: flex; justify-content: space-between; gap: 12px; }
        .val { color: #f8fafc; font-weight: 600; }
      </style>
      <div class="card">
        <div class="title">OBS 课堂性能监控 (Ctrl+Shift+P)</div>
        <div id="rows"></div>
      </div>
    `;
    this.rowsEl = this.shadow.getElementById("rows");
    document.body.appendChild(this.hostEl);
  }

  toggle() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  setVisible(show) {
    const next = Boolean(show);
    if (next === this.visible) return;
    this.visible = next;
    this.hostEl.style.display = next ? "block" : "none";
    if (next) {
      this.frames = 0;
      this.lastSampleTs = performance.now();
      this.renderNow();
      this.loop();
    } else if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  loop() {
    if (!this.visible) return;
    this.rafId = requestAnimationFrame((now) => {
      this.frames += 1;
      const dt = now - this.lastSampleTs;
      if (dt >= 500) {
        this.fps = Math.round((this.frames * 1000) / dt);
        this.frames = 0;
        this.lastSampleTs = now;
        this.renderNow();
      }
      this.loop();
    });
  }

  renderNow() {
    const m = this.getMetrics();
    const heapMB = performance?.memory?.usedJSHeapSize
      ? `${(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1)} MB`
      : "N/A";

    const items = [
      ["FPS", `${this.fps || "--"}`],
      ["网页条带/显存", `${m.activeBands ?? 0} 段 / ${m.estimatedVramMB ?? 0} MB`],
      ["网页批注笔数", `${m.webStrokes ?? 0}`],
      ["白板笔数/重绘", `${m.boardStrokes ?? 0} / ${m.historyRenderCount ?? 0}`],
      ["JS Heap", heapMB]
    ];
    this.rowsEl.innerHTML = items
      .map(([k, v]) => `<div class="row"><span>${k}</span><span class="val">${v}</span></div>`)
      .join("");
  }

  destroy() {
    this.setVisible(false);
    this.hostEl.remove();
  }
}
