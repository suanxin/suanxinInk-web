// SPDX-License-Identifier: Apache-2.0

const PEN_COLORS = [
  { id: "red", hex: "#dc2626", label: "红" },
  { id: "blue", hex: "#2563eb", label: "蓝" },
  { id: "black", hex: "#0f172a", label: "黑" },
  { id: "green", hex: "#16a34a", label: "绿" },
  { id: "orange", hex: "#ea580c", label: "橙" }
];

const HL_COLORS = [
  { id: "yellow", hex: "#fde047", label: "黄" },
  { id: "lime", hex: "#86efac", label: "绿" },
  { id: "pink", hex: "#f9a8d4", label: "粉" }
];

/**
 * Shadow DOM isolated floating classroom toolbar.
 * Zero CSS interference with host website (suanxin.xyz).
 */
export class ShadowToolbar {
  constructor(options) {
    this.onAction = options.onAction || (() => {});
    this.collapsed = false;

    this.hostEl = document.createElement("div");
    this.hostEl.className = "suanxin-ink-toolbar-host";
    this.hostEl.style.position = "fixed";
    this.hostEl.style.bottom = "16px";
    this.hostEl.style.left = "50%";
    this.hostEl.style.transform = "translateX(-50%)";
    this.hostEl.style.zIndex = "2147483000";

    this.shadow = this.hostEl.attachShadow({ mode: "open" });
    this.shadow.innerHTML = `
      <style>
        :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
        .bar {
          display: flex; align-items: center; gap: 6px; padding: 6px 10px;
          background: rgba(15, 23, 42, 0.94); color: #f8fafc;
          border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 12px;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28); backdrop-filter: blur(8px);
          user-select: none; flex-wrap: nowrap; max-width: 96vw; overflow-x: auto;
        }
        .sep { width: 1px; height: 22px; background: rgba(148, 163, 184, 0.3); flex-shrink: 0; }
        button {
          border: 1px solid transparent; background: transparent; color: #e2e8f0;
          padding: 5px 8px; border-radius: 7px; font-size: 12px; cursor: pointer;
          white-space: nowrap; display: inline-flex; align-items: center; gap: 4px;
        }
        button:hover { background: rgba(255, 255, 255, 0.12); }
        button.active { background: #2563eb; color: #ffffff; border-color: #60a5fa; font-weight: 600; }
        button.warn { color: #fca5a5; }
        button:disabled { opacity: 0.35; cursor: not-allowed; }
        .swatches { display: inline-flex; align-items: center; gap: 4px; }
        .swatch {
          width: 18px; height: 18px; border-radius: 999px; padding: 0;
          border: 2px solid rgba(255,255,255,0.35); cursor: pointer;
        }
        .swatch.active { border-color: #ffffff; transform: scale(1.16); }
        .pill {
          font-size: 11px; color: #cbd5e1; padding: 2px 6px;
          background: rgba(255,255,255,0.08); border-radius: 6px; white-space: nowrap;
        }
        .collapsed-btn {
          background: rgba(15, 23, 42, 0.92); color: #fff; border: 1px solid #3b82f6;
          padding: 7px 14px; border-radius: 999px; font-size: 12px; font-weight: 600;
          box-shadow: 0 6px 18px rgba(0,0,0,0.25);
        }
      </style>
      <div class="bar" id="bar">
        <button data-act="mode:web" title="仅网页批注">网页</button>
        <button data-act="mode:split" title="左右分屏授课">分屏</button>
        <button data-act="mode:whiteboard" title="全屏纯白板">白板</button>
        <button data-act="swap" title="左右互换分屏">互换</button>
        <button data-act="lockBoard" title="切换网页 URL 时锁定白板不切换">锁板</button>
        <div class="sep"></div>
        <button data-act="tool:pen" title="画笔 (P)">画笔</button>
        <button data-act="tool:highlighter" title="荧光笔 (H)">荧光</button>
        <button data-act="tool:eraser" title="整笔橡皮擦 (E)">橡皮</button>
        <button data-act="tool:laser" title="激光笔 (L)">激光</button>
        <button data-act="tool:browse" title="浏览穿透 / 选中白板图片 (V)">浏览</button>
        <div class="sep"></div>
        <div class="swatches" id="swatches"></div>
        <button data-act="width:2.5" title="细笔">细</button>
        <button data-act="width:4" title="中笔">中</button>
        <button data-act="width:6.5" title="粗笔">粗</button>
        <div class="sep"></div>
        <button data-act="undo" title="撤销 (Ctrl+Z)">撤销</button>
        <button data-act="redo" title="重做 (Ctrl+Y)">重做</button>
        <button data-act="clearWeb" class="warn" title="清空当前网页批注">清网页</button>
        <button data-act="clearBoard" class="warn" title="清空当前白板页">清白板</button>
        <div class="sep"></div>
        <button data-act="pagePrev" title="上一页白板">◀</button>
        <span class="pill" id="page-ind">1/1</span>
        <button data-act="pageNext" title="下一页白板">▶</button>
        <button data-act="pageAdd" title="新建白板页">+</button>
        <span class="pill" id="zoom-ind">100%</span>
        <button data-act="zoomReset" title="重置缩放">1:1</button>
        <button data-act="toggleCollapse" title="收起工具栏">收起</button>
      </div>
      <button class="collapsed-btn" id="expand-btn" style="display:none;" data-act="toggleCollapse">展开算心工具栏</button>
    `;

    this.barEl = this.shadow.getElementById("bar");
    this.expandBtn = this.shadow.getElementById("expand-btn");
    this.swatchesEl = this.shadow.getElementById("swatches");
    this.pageIndEl = this.shadow.getElementById("page-ind");
    this.zoomIndEl = this.shadow.getElementById("zoom-ind");

    this.shadow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "toggleCollapse") {
        this.collapsed = !this.collapsed;
        this.barEl.style.display = this.collapsed ? "none" : "flex";
        this.expandBtn.style.display = this.collapsed ? "inline-flex" : "none";
        return;
      }
      this.onAction(act);
    });

    document.body.appendChild(this.hostEl);
  }

  renderState(state) {
    const setActive = (act, on) => {
      const el = this.shadow.querySelector(`[data-act="${act}"]`);
      if (el) el.classList.toggle("active", Boolean(on));
    };

    setActive("mode:web", state.mode === "web");
    setActive("mode:split", state.mode === "split");
    setActive("mode:whiteboard", state.mode === "whiteboard");
    setActive("swap", state.swapped);
    setActive("lockBoard", state.whiteboardLocked);

    setActive("tool:pen", state.tool === "pen");
    setActive("tool:highlighter", state.tool === "highlighter");
    setActive("tool:eraser", state.tool === "eraser");
    setActive("tool:laser", state.tool === "laser");
    setActive("tool:browse", state.tool === "browse");

    setActive("width:2.5", state.penWidth === 2.5);
    setActive("width:4", state.penWidth === 4);
    setActive("width:6.5", state.penWidth === 6.5);

    const palette = state.tool === "highlighter" ? HL_COLORS : PEN_COLORS;
    const activeColor = state.tool === "highlighter" ? state.hlColor : state.penColor;
    this.swatchesEl.innerHTML = palette
      .map(
        (c) => `<button class="swatch ${c.hex === activeColor ? "active" : ""}" style="background:${c.hex}" data-act="color:${c.hex}" title="${c.label}"></button>`
      )
      .join("");

    const undoBtn = this.shadow.querySelector('[data-act="undo"]');
    const redoBtn = this.shadow.querySelector('[data-act="redo"]');
    if (undoBtn) undoBtn.disabled = !state.canUndo;
    if (redoBtn) redoBtn.disabled = !state.canRedo;

    this.pageIndEl.textContent = `${state.activeBoardIndex + 1}/${state.boardPageCount}`;
    this.zoomIndEl.textContent = `${Math.round((state.zoom || 1) * 100)}%`;
  }

  destroy() {
    this.hostEl.remove();
  }
}
