// SPDX-License-Identifier: Apache-2.0

/**
 * Shadow DOM floating classroom countdown timer widget for live teaching.
 * Compact, non-intrusive, hidden by default, zero timer overhead when paused/closed.
 */
export class ClassroomTimer {
  constructor() {
    this.visible = false;
    this.remainingSec = 300; // Default 5 min
    this.initialSec = 300;
    this.running = false;
    this.intervalId = null;

    this.hostEl = document.createElement("div");
    this.hostEl.className = "suanxin-ink-timer-host";
    this.hostEl.style.cssText = "position:fixed;top:14px;left:16px;z-index:2147483002;display:none;";

    this.shadow = this.hostEl.attachShadow({ mode: "open" });
    this.shadow.innerHTML = `
      <style>
        :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }
        .box {
          background: rgba(15, 23, 42, 0.93); color: #f8fafc;
          border: 1px solid rgba(148, 163, 184, 0.32); border-radius: 12px;
          padding: 10px 12px; box-shadow: 0 10px 26px rgba(0,0,0,0.28);
          display: flex; flex-direction: column; gap: 8px; min-width: 196px; user-select: none;
        }
        .box.done { border-color: #ef4444; box-shadow: 0 0 18px rgba(239, 68, 68, 0.45); }
        .head { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: #94a3b8; }
        .time { font-family: ui-monospace, Consolas, monospace; font-size: 30px; font-weight: 700; text-align: center; letter-spacing: 1px; }
        .row { display: flex; gap: 4px; justify-content: center; flex-wrap: wrap; }
        button {
          border: 1px solid rgba(148,163,184,0.25); background: rgba(255,255,255,0.08);
          color: #e2e8f0; border-radius: 6px; padding: 4px 8px; font-size: 11px; cursor: pointer;
        }
        button:hover { background: rgba(255,255,255,0.18); }
        button.primary { background: #2563eb; border-color: #60a5fa; color: #fff; font-weight: 600; }
      </style>
      <div class="box" id="box">
        <div class="head">
          <span>课堂倒计时</span>
          <button data-act="close" title="关闭">✕</button>
        </div>
        <div class="time" id="display">05:00</div>
        <div class="row">
          <button data-act="preset:60">1分</button>
          <button data-act="preset:180">3分</button>
          <button data-act="preset:300">5分</button>
          <button data-act="preset:600">10分</button>
        </div>
        <div class="row">
          <button class="primary" id="start-btn" data-act="toggleRun">开始</button>
          <button data-act="reset">重置</button>
        </div>
      </div>
    `;

    this.boxEl = this.shadow.getElementById("box");
    this.displayEl = this.shadow.getElementById("display");
    this.startBtn = this.shadow.getElementById("start-btn");

    this.shadow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "close") this.setVisible(false);
      else if (act === "toggleRun") this.toggleRun();
      else if (act === "reset") this.reset();
      else if (act.startsWith("preset:")) this.setDuration(Number(act.slice(7)));
    });

    document.body.appendChild(this.hostEl);
    this.render();
  }

  setVisible(show) {
    this.visible = Boolean(show);
    this.hostEl.style.display = this.visible ? "block" : "none";
    if (!this.visible) this.pause();
  }

  toggle() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  setDuration(seconds) {
    this.pause();
    this.initialSec = Math.max(10, Math.round(seconds));
    this.remainingSec = this.initialSec;
    this.render();
  }

  toggleRun() {
    if (this.running) this.pause();
    else this.start();
  }

  start() {
    if (this.running) return;
    if (this.remainingSec <= 0) this.remainingSec = this.initialSec;
    this.running = true;
    this.intervalId = setInterval(() => {
      this.remainingSec = Math.max(0, this.remainingSec - 1);
      if (this.remainingSec === 0) this.pause();
      this.render();
    }, 1000);
    this.render();
  }

  pause() {
    this.running = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.render();
  }

  reset() {
    this.pause();
    this.remainingSec = this.initialSec;
    this.render();
  }

  render() {
    const m = Math.floor(this.remainingSec / 60);
    const s = this.remainingSec % 60;
    this.displayEl.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    this.startBtn.textContent = this.running ? "暂停" : "开始";
    this.boxEl.classList.toggle("done", this.remainingSec === 0);
  }

  destroy() {
    this.pause();
    this.hostEl.remove();
  }
}
