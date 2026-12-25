// SPDX-License-Identifier: Apache-2.0

export const PEN_COLORS = [
  { id: "red", hex: "#dc2626", label: "红 (1)" },
  { id: "blue", hex: "#2563eb", label: "蓝 (2)" },
  { id: "black", hex: "#0f172a", label: "黑 (3)" },
  { id: "green", hex: "#16a34a", label: "绿 (4)" },
  { id: "orange", hex: "#ea580c", label: "橙 (5)" }
];

export const HL_COLORS = [
  { id: "yellow", hex: "#fde047", label: "黄 (1)" },
  { id: "lime", hex: "#86efac", label: "绿 (2)" },
  { id: "pink", hex: "#f9a8d4", label: "粉 (3)" }
];

/**
 * Pure helper to clamp and snap a floating toolbar rectangle to the nearest viewport edge.
 */
export function snapToolbarPosition(x, y, width, height, viewportW, viewportH, margin = 14) {
  const maxLeft = Math.max(margin, viewportW - width - margin);
  const maxTop = Math.max(margin, viewportH - height - margin);
  let left = Math.max(margin, Math.min(maxLeft, x));
  let top = Math.max(margin, Math.min(maxTop, y));

  const distTop = top - margin;
  const distBottom = maxTop - top;
  const distLeft = left - margin;
  const distRight = maxLeft - left;
  const minDist = Math.min(distTop, distBottom, distLeft, distRight);

  let edge = "bottom";
  if (minDist === distTop) {
    top = margin;
    edge = "top";
  } else if (minDist === distBottom) {
    top = maxTop;
    edge = "bottom";
  } else if (minDist === distLeft) {
    left = margin;
    edge = "left";
  } else {
    left = maxLeft;
    edge = "right";
  }
  return { left: Math.round(left), top: Math.round(top), edge };
}

/**
 * Shadow DOM isolated floating classroom toolbar.
 * Supports drag-and-edge-snap, collapse (Tab), PNG/JSON backup actions,
 * full G01-G12 element tools, and non-blocking toast feedback.
 */
const BRAND_LOGO_SVG = `<svg class="brand-logo" viewBox="0 0 256 256" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="14" y="14" width="228" height="228" rx="54" fill="#A855F7" stroke="#00E5FF" stroke-width="6"/>
  <circle cx="172" cy="62" r="23.5" fill="#000000"/>
  <circle cx="172" cy="62" r="20" fill="#00E5FF"/>
  <g transform="translate(128,128) rotate(-45) translate(-128,-128)">
    <rect x="107" y="65" width="42" height="98" rx="21" fill="#000000"/>
    <polygon points="107,163 149,163 128,206" fill="#000000"/>
    <rect x="112" y="70" width="32" height="93" rx="16" fill="#FFFFFF"/>
    <polygon points="112,163 144,163 128,201" fill="#FFFFFF"/>
    <polygon points="121,185 135,185 128,201" fill="#00E5FF"/>
  </g>
  <g stroke-linecap="round" stroke-linejoin="round">
    <path d="M 148 158 L 148 196 M 148 158 C 148 158 178 158 178 170 L 178 196" stroke="#000000" stroke-width="13"/>
    <path d="M 192 134 L 192 196 M 194 172 L 218 158 M 198 168 L 220 196" stroke="#000000" stroke-width="13"/>
    <path d="M 148 158 L 148 196 M 148 158 C 148 158 178 158 178 170 L 178 196" stroke="#00E5FF" stroke-width="9.5"/>
    <path d="M 192 134 L 192 196 M 194 172 L 218 158 M 198 168 L 220 196" stroke="#00E5FF" stroke-width="9.5"/>
  </g>
</svg>`;

export class ShadowToolbar {
  constructor(options) {
    this.onAction = options.onAction || (() => {});
    this.showExit = Boolean(options.showExit);
    this.collapsed = false;
    this.dragState = null;
    this.toastTimer = null;

    this.hostEl = document.createElement("div");
    this.hostEl.className = "suanxin-ink-toolbar-host";
    this.hostEl.style.position = "fixed";
    this.hostEl.style.bottom = "14px";
    this.hostEl.style.left = "50%";
    this.hostEl.style.transform = "translateX(-50%)";
    this.hostEl.style.zIndex = "2147483000";

    this.shadow = this.hostEl.attachShadow({ mode: "open" });
    this.shadow.innerHTML = `
      <style>
        :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
        .wrap { display: flex; flex-direction: column; align-items: center; gap: 6px; }
        .toast {
          display: none; background: rgba(15, 23, 42, 0.94); color: #38bdf8;
          border: 1px solid rgba(56, 189, 248, 0.45); border-radius: 999px;
          padding: 4px 12px; font-size: 12px; box-shadow: 0 6px 18px rgba(0,0,0,0.25);
        }
        .subbar {
          display: none; align-items: center; gap: 5px; padding: 5px 9px;
          background: rgba(30, 41, 59, 0.96); color: #f8fafc;
          border: 1px solid rgba(96, 165, 250, 0.35); border-radius: 10px;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); user-select: none;
          flex-wrap: wrap; max-width: 96vw;
        }
        .subbar.open { display: flex; }
        .sub-label { font-size: 11px; color: #94a3b8; margin-right: 2px; }
        .bar {
          display: flex; align-items: center; gap: 5px; padding: 6px 9px;
          background: rgba(15, 23, 42, 0.94); color: #f8fafc;
          border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 12px;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28); backdrop-filter: blur(8px);
          user-select: none; flex-wrap: nowrap; max-width: 97vw; overflow-x: auto;
        }
        .drag-handle {
          cursor: grab; display: inline-flex; align-items: center; justify-content: center;
          width: 28px; height: 28px; padding: 2px; border-radius: 7px;
          touch-action: none; flex-shrink: 0; transition: background 0.15s ease, transform 0.15s ease;
        }
        .drag-handle:hover { background: rgba(255, 255, 255, 0.12); }
        .drag-handle:active { cursor: grabbing; transform: scale(0.95); }
        .drag-handle .brand-logo { width: 22px; height: 22px; display: block; pointer-events: none; }
        .sep { width: 1px; height: 20px; background: rgba(148, 163, 184, 0.3); flex-shrink: 0; }
        button {
          border: 1px solid transparent; background: transparent; color: #e2e8f0;
          padding: 4px 7px; border-radius: 7px; font-size: 12px; cursor: pointer;
          white-space: nowrap; display: inline-flex; align-items: center; gap: 3px;
        }
        button:hover { background: rgba(255, 255, 255, 0.12); }
        button.active { background: #2563eb; color: #ffffff; border-color: #60a5fa; font-weight: 600; }
        button.warn { color: #fca5a5; }
        button.exit-btn {
          position: sticky; right: 0; flex-shrink: 0;
          background: rgba(185, 28, 28, 0.92); color: #ffffff;
          border-color: rgba(248, 113, 113, 0.55); font-weight: 600;
          box-shadow: -8px 0 12px rgba(15, 23, 42, 0.92);
        }
        button.exit-btn:hover { background: #dc2626; border-color: #fca5a5; }
        button:disabled { opacity: 0.35; cursor: not-allowed; }
        .swatches { display: inline-flex; align-items: center; gap: 4px; }
        .swatch {
          width: 17px; height: 17px; border-radius: 999px; padding: 0;
          border: 2px solid rgba(255,255,255,0.35); cursor: pointer;
        }
        .swatch.active { border-color: #ffffff; transform: scale(1.16); }
        .pill {
          font-size: 11px; color: #cbd5e1; padding: 2px 6px;
          background: rgba(255,255,255,0.08); border-radius: 6px; white-space: nowrap;
        }
        button.collapsed-btn {
          background: rgba(15, 23, 42, 0.92); color: #fff; border: 1px solid rgba(56, 189, 248, 0.55);
          width: 42px; height: 42px; padding: 0; border-radius: 13px;
          display: inline-flex; align-items: center; justify-content: center;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35), 0 0 14px rgba(168, 85, 247, 0.28);
          backdrop-filter: blur(8px); cursor: pointer;
          transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease;
        }
        button.collapsed-btn:hover {
          background: rgba(30, 41, 59, 0.96); border-color: #38bdf8; transform: scale(1.06);
        }
        button.collapsed-btn .brand-logo { width: 28px; height: 28px; display: block; pointer-events: none; }
      </style>
      <div class="wrap">
        <div class="toast" id="toast"></div>
        <div class="subbar" id="subbar">
          <span class="sub-label">几何:</span>
          <button data-act="tool:line" title="手绘直线 (L，Shift锁45°)">直线</button>
          <button data-act="tool:arrow" title="手绘箭头 (A，可吸附节点)">箭头</button>
          <button data-act="tool:rect" title="手绘矩形 (R，Shift正方形)">矩形</button>
          <button data-act="tool:diamond" title="手绘菱形 (D，流程图判断框)">菱形</button>
          <button data-act="tool:ellipse" title="手绘椭圆 (O，Shift正圆)">椭圆</button>
          <button data-act="tool:text" title="点击白板原位输入文字 (T)">文字</button>
          <button data-act="toggleFillHatch" title="切换45°手绘排线填充 (F)">排线</button>
          <div class="sep"></div>
          <span class="sub-label">算法:</span>
          <button data-act="tool:array" title="拖拽拉出横/纵向带下标数组 (S)">数组</button>
          <button data-act="tool:matrix" title="拖拽拉出二维矩阵/DP表 (G)">矩阵</button>
          <button data-act="tool:graph-node" title="点击放置自动编号图论节点 (N)">图节点</button>
          <button data-act="tool:step-badge" title="点击放置自动编号步骤徽章">步骤</button>
          <button data-act="insert:web-card" title="在白板中插入可交互网页卡片">网页卡</button>
          <button data-act="resetCounters" title="重置节点与步骤编号为 1 (Shift+N)">重置号</button>
          <div class="sep"></div>
          <span class="sub-label">墨迹:</span>
          <button data-act="toggleSmartShape" title="手绘停顿300ms自动规整为几何图形">智能图形</button>
          <button data-act="toggleTempInk" title="临时讲解墨迹，1.8秒后自动淡出（画笔按住 Ctrl 也可临时落笔）">临时笔</button>
          <div class="sep"></div>
          <span class="sub-label">画纸:</span>
          <button data-act="paper:dot">点阵</button>
          <button data-act="paper:grid">方格</button>
          <button data-act="paper:ruled">横线</button>
          <button data-act="paper:blank">纯白</button>
          <button data-act="paper:chalkboard">黑板</button>
          <div class="sep"></div>
          <button data-act="toggleTimer" title="开关悬浮课堂倒计时">倒计时</button>
          <button data-act="lockImage" title="锁定/解锁选中对象 (Ctrl+L)">锁定</button>
          <button data-act="unlockImages" title="解除当前页所有锁定">全解锁</button>
        </div>
        <div class="bar" id="bar">
          <span class="drag-handle" id="drag-handle" title="算心墨迹 · 拖拽移动工具栏并自动吸边" aria-label="拖拽移动工具栏">${BRAND_LOGO_SVG}</span>
          <button data-act="mode:web" title="仅网页批注">网页</button>
          <button data-act="mode:split" title="左右分屏授课">分屏</button>
          <button data-act="mode:whiteboard" title="全屏纯白板">白板</button>
          <button data-act="swap" title="左右互换分屏">互换</button>
          <button data-act="lockBoard" title="切换网页 URL 时锁定白板不切换">锁板</button>
          <button data-act="toggleWebAnnot" title="开关网页批注 (Alt+W，关闭后左侧网页自由浏览点击，右侧白板照常书写)">页注</button>
          <div class="sep"></div>
          <button data-act="tool:pen" title="画笔 (P，停顿自动规整，按住 Ctrl 为临时笔)">画笔</button>
          <button data-act="tool:highlighter" title="荧光笔 (H)">荧光</button>
          <button data-act="tool:eraser" title="整笔橡皮擦 (E)">橡皮</button>
          <button data-act="tool:laser" title="激光笔 (K)">激光</button>
          <button data-act="tool:browse" title="浏览穿透 / 框选移动图元与图片 (V，任意工具下按住 Alt+左键也可临时选中)">选择</button>
          <button data-act="toggleSubbar" title="展开几何图形、算法图元、智能图形、画纸与倒计时">图元▾</button>
          <div class="sep"></div>
          <div class="swatches" id="swatches"></div>
          <button data-act="width:2.5" title="细笔 ([)">细</button>
          <button data-act="width:4" title="中笔">中</button>
          <button data-act="width:6.5" title="粗笔 (])">粗</button>
          <div class="sep"></div>
          <button data-act="undo" title="撤销 (Ctrl+Z)">撤销</button>
          <button data-act="redo" title="重做 (Ctrl+Y)">重做</button>
          <button data-act="clearWeb" class="warn" title="清空当前网页批注">清网页</button>
          <button data-act="clearBoard" class="warn" title="清空当前白板未锁定对象">清白板</button>
          <div class="sep"></div>
          <button data-act="pagePrev" title="上一页白板 (PageUp)">◀</button>
          <span class="pill" id="page-ind">1/1</span>
          <button data-act="pageNext" title="下一页白板 (PageDown)">▶</button>
          <button data-act="pageAdd" title="新建白板页">+</button>
          <span class="pill" id="zoom-ind">100%</span>
          <button data-act="zoomReset" title="重置缩放">1:1</button>
          <div class="sep"></div>
          <button data-act="exportPng" title="导出当前白板页为高清 PNG">存PNG</button>
          <button data-act="exportBackup" title="导出全部板书 JSON 备份">备份</button>
          <button data-act="importBackup" title="从 JSON 备份恢复板书">恢复</button>
          <button data-act="toggleHud" title="开关 OBS 性能监控 (Ctrl+Shift+P)">监控</button>
          <button data-act="toggleCollapse" title="收起工具栏 (Tab)">收起</button>
          ${this.showExit ? '<button data-act="exit" class="exit-btn" title="退出批注并返回普通页面">退出</button>' : ""}
        </div>
        <button class="collapsed-btn" id="expand-btn" style="display:none;" data-act="toggleCollapse" title="展开算心墨迹工具栏 (Tab)" aria-label="展开算心墨迹工具栏">${BRAND_LOGO_SVG}</button>
      </div>
    `;

    this.barEl = this.shadow.getElementById("bar");
    this.subbarEl = this.shadow.getElementById("subbar");
    this.expandBtn = this.shadow.getElementById("expand-btn");
    this.dragHandleEl = this.shadow.getElementById("drag-handle");
    this.toastEl = this.shadow.getElementById("toast");
    this.swatchesEl = this.shadow.getElementById("swatches");
    this.pageIndEl = this.shadow.getElementById("page-ind");
    this.zoomIndEl = this.shadow.getElementById("zoom-ind");

    this.shadow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "toggleCollapse") {
        this.toggleCollapse();
        return;
      }
      if (act === "toggleSubbar") {
        this.subbarEl.classList.toggle("open");
        return;
      }
      this.onAction(act);
    });

    this.bindDragSnap();
    document.body.appendChild(this.hostEl);
  }

  bindDragSnap() {
    this.dragHandleEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const rect = this.hostEl.getBoundingClientRect();
      this.hostEl.style.transform = "none";
      this.hostEl.style.bottom = "auto";
      this.hostEl.style.right = "auto";
      this.hostEl.style.left = `${rect.left}px`;
      this.hostEl.style.top = `${rect.top}px`;
      try { this.dragHandleEl.setPointerCapture(e.pointerId); } catch {}
      this.dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top
      };
    });

    this.dragHandleEl.addEventListener("pointermove", (e) => {
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      const dx = e.clientX - this.dragState.startX;
      const dy = e.clientY - this.dragState.startY;
      this.hostEl.style.left = `${this.dragState.origLeft + dx}px`;
      this.hostEl.style.top = `${this.dragState.origTop + dy}px`;
    });

    const endDrag = (e) => {
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      this.dragState = null;
      const rect = this.hostEl.getBoundingClientRect();
      const snapped = snapToolbarPosition(
        rect.left,
        rect.top,
        rect.width,
        rect.height,
        window.innerWidth,
        window.innerHeight
      );
      this.hostEl.style.left = `${snapped.left}px`;
      this.hostEl.style.top = `${snapped.top}px`;
    };

    this.dragHandleEl.addEventListener("pointerup", endDrag);
    this.dragHandleEl.addEventListener("pointercancel", endDrag);
  }

  toggleCollapse() {
    this.collapsed = !this.collapsed;
    this.barEl.style.display = this.collapsed ? "none" : "flex";
    if (this.collapsed) this.subbarEl.classList.remove("open");
    this.expandBtn.style.display = this.collapsed ? "inline-flex" : "none";
  }

  showToast(message, durationMs = 2400) {
    this.toastEl.textContent = message;
    this.toastEl.style.display = "block";
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.style.display = "none";
    }, durationMs);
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
    setActive("toggleWebAnnot", state.webAnnotationEnabled !== false);
    setActive("toggleHud", state.hudVisible);

    setActive("tool:pen", state.tool === "pen");
    setActive("tool:highlighter", state.tool === "highlighter");
    setActive("tool:eraser", state.tool === "eraser");
    setActive("tool:laser", state.tool === "laser");
    setActive("tool:browse", state.tool === "browse");
    setActive("tool:line", state.tool === "line");
    setActive("tool:arrow", state.tool === "arrow");
    setActive("tool:rect", state.tool === "rect");
    setActive("tool:diamond", state.tool === "diamond");
    setActive("tool:ellipse", state.tool === "ellipse");
    setActive("tool:text", state.tool === "text");
    setActive("tool:array", state.tool === "array");
    setActive("tool:matrix", state.tool === "matrix");
    setActive("tool:graph-node", state.tool === "graph-node");
    setActive("tool:step-badge", state.tool === "step-badge");
    setActive("toggleFillHatch", state.fillHatch);
    setActive("toggleSmartShape", state.smartShape);
    setActive("toggleTempInk", state.tempInk);

    setActive("paper:dot", state.paperTemplate === "dot");
    setActive("paper:grid", state.paperTemplate === "grid");
    setActive("paper:ruled", state.paperTemplate === "ruled");
    setActive("paper:blank", state.paperTemplate === "blank");
    setActive("paper:chalkboard", state.paperTemplate === "chalkboard");
    setActive("toggleTimer", state.timerVisible);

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
    clearTimeout(this.toastTimer);
    this.hostEl.remove();
  }
}
