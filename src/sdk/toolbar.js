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

export const PEN_WIDTH_LEVELS = [
  { value: 2.5, label: "细", dotSize: 4 },
  { value: 4, label: "中", dotSize: 7 },
  { value: 6.5, label: "粗", dotSize: 10 }
];

export function getNextPenWidth(currentWidth) {
  const idx = PEN_WIDTH_LEVELS.findIndex((w) => w.value === currentWidth);
  const nextIdx = idx >= 0 ? (idx + 1) % PEN_WIDTH_LEVELS.length : 1;
  return PEN_WIDTH_LEVELS[nextIdx].value;
}

const MODE_LABELS = {
  web: "网页",
  split: "分屏",
  whiteboard: "白板"
};

const SUBBAR_TOOLS = new Set([
  "line", "arrow", "rect", "diamond", "ellipse", "text",
  "array", "matrix", "graph-node", "step-badge"
]);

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
 * Supports drag-and-edge-snap, collapse (Tab), compact merged menus, PNG/JSON backup actions,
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
    this.currentPenWidth = 4;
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
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); backdrop-filter: blur(8px);
          user-select: none; flex-wrap: wrap; max-width: 96vw;
        }
        .subbar.open { display: flex; }
        .sub-label { font-size: 11px; color: #94a3b8; margin-right: 2px; }
        .bar {
          display: flex; align-items: center; gap: 4px; padding: 5px 8px;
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
        .sep { width: 1px; height: 18px; background: rgba(148, 163, 184, 0.28); flex-shrink: 0; margin: 0 1px; }
        button {
          border: 1px solid transparent; background: transparent; color: #e2e8f0;
          padding: 4px 7px; border-radius: 7px; font-size: 12px; cursor: pointer;
          white-space: nowrap; display: inline-flex; align-items: center; gap: 4px;
        }
        button:hover { background: rgba(255, 255, 255, 0.12); }
        button.active { background: #2563eb; color: #ffffff; border-color: #60a5fa; font-weight: 600; }
        button.panel-open { background: rgba(56, 189, 248, 0.18); border-color: rgba(56, 189, 248, 0.45); color: #f8fafc; }
        button.icon-btn { padding: 4px 6px; font-size: 13px; line-height: 1; }
        button.warn { color: #fca5a5; }
        button.warn:hover { background: rgba(239, 68, 68, 0.18); }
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
        .width-dot {
          display: inline-block; border-radius: 999px; background: currentColor; flex-shrink: 0;
        }
        .pill {
          font-size: 11px; color: #cbd5e1; padding: 2px 6px;
          background: rgba(255,255,255,0.08); border-radius: 6px; white-space: nowrap;
        }
        button.pill-btn {
          font-size: 11px; color: #cbd5e1; padding: 3px 6px;
          background: rgba(255,255,255,0.08); border-radius: 6px;
        }
        button.pill-btn:hover { background: rgba(255,255,255,0.16); color: #ffffff; }
        .pager { display: inline-flex; align-items: center; gap: 2px; }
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

        <!-- 1. Layout & View Popover -->
        <div class="subbar" id="layout-panel">
          <span class="sub-label">视图:</span>
          <button data-act="mode:web" data-autoclose="layout" title="仅网页批注">网页</button>
          <button data-act="mode:split" data-autoclose="layout" title="左右分屏授课">分屏</button>
          <button data-act="mode:whiteboard" data-autoclose="layout" title="全屏纯白板">白板</button>
          <div class="sep"></div>
          <button data-act="swap" title="左右互换分屏">左右互换</button>
          <button data-act="lockBoard" title="切换网页 URL 时锁定白板不切换">锁板</button>
        </div>

        <!-- 2. Geometry, Algorithm Primitives, Ink & Paper Popover -->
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

        <!-- 3. More / Clear / Export / System Popover -->
        <div class="subbar" id="more-panel">
          <span class="sub-label">白板:</span>
          <button data-act="pageAdd" data-autoclose="more" title="新建白板页">+ 新建页</button>
          <div class="sep"></div>
          <span class="sub-label">清空:</span>
          <button data-act="clearWeb" data-autoclose="more" class="warn" title="清空当前网页批注">清网页</button>
          <button data-act="clearBoard" data-autoclose="more" class="warn" title="清空当前白板未锁定对象">清白板</button>
          <div class="sep"></div>
          <span class="sub-label">导出:</span>
          <button data-act="exportPng" data-autoclose="more" title="导出当前白板页为高清 PNG">存PNG</button>
          <button data-act="exportBackup" data-autoclose="more" title="导出全部板书 JSON 备份">备份</button>
          <button data-act="importBackup" data-autoclose="more" title="从 JSON 备份恢复板书">恢复</button>
          <div class="sep"></div>
          <button data-act="toggleHud" title="开关 OBS 性能监控 (Ctrl+Shift+P)">OBS 监控</button>
        </div>

        <!-- Compact Single-Row Main Toolbar -->
        <div class="bar" id="bar">
          <span class="drag-handle" id="drag-handle" title="算心墨迹 · 拖拽移动工具栏并自动吸边" aria-label="拖拽移动工具栏">${BRAND_LOGO_SVG}</span>
          <button id="mode-trigger" data-act="toggleLayoutPanel" title="切换视图布局（网页 / 分屏 / 白板 / 左右互换 / 锁板）">分屏▾</button>
          <button data-act="toggleWebAnnot" title="开关网页批注 (Alt+W，关闭后左侧网页自由浏览点击，右侧白板照常书写)">页注</button>
          <div class="sep"></div>
          <button data-act="tool:pen" title="画笔 (P，停顿自动规整，按住 Ctrl 为临时笔)">画笔</button>
          <button data-act="tool:highlighter" title="荧光笔 (H)">荧光</button>
          <button data-act="tool:eraser" title="整笔橡皮擦 (E)">橡皮</button>
          <button data-act="tool:laser" title="激光笔 (K)">激光</button>
          <button data-act="tool:browse" title="浏览穿透 / 框选移动图元与图片 (V，任意工具下按住 Alt+左键也可临时选中)">选择</button>
          <button id="subbar-trigger" data-act="toggleSubbar" title="展开几何图形、算法图元、智能图形、画纸与倒计时">图元▾</button>
          <div class="sep"></div>
          <div class="swatches" id="swatches"></div>
          <button id="width-cycle" data-act="cycleWidth" title="切换笔宽：细 / 中 / 粗 (快捷键 [ / ])">
            <span class="width-dot" id="width-dot" style="width:7px;height:7px;"></span>
            <span id="width-label">中</span>
          </button>
          <div class="sep"></div>
          <button class="icon-btn" data-act="undo" title="撤销 (Ctrl+Z)" aria-label="撤销">↩</button>
          <button class="icon-btn" data-act="redo" title="重做 (Ctrl+Y)" aria-label="重做">↪</button>
          <div class="sep"></div>
          <div class="pager">
            <button class="icon-btn" data-act="pagePrev" title="上一页白板 (PageUp)" aria-label="上一页">‹</button>
            <span class="pill" id="page-ind" title="当前白板页码">1/1</span>
            <button class="icon-btn" data-act="pageNext" title="下一页白板 (PageDown)" aria-label="下一页">›</button>
          </div>
          <button class="pill-btn" id="zoom-ind" data-act="zoomReset" title="点击重置缩放至 100%">100%</button>
          <div class="sep"></div>
          <button id="more-trigger" class="icon-btn" data-act="toggleMorePanel" title="更多操作（新建页 / 清空 / 存PNG / 备份恢复 / OBS 监控）" aria-label="更多操作">⋯</button>
          <button data-act="toggleCollapse" title="收起工具栏 (Tab)">收起</button>
          ${this.showExit ? '<button data-act="exit" class="exit-btn" title="退出批注并返回普通页面">退出</button>' : ""}
        </div>
        <button class="collapsed-btn" id="expand-btn" style="display:none;" data-act="toggleCollapse" title="展开算心墨迹工具栏 (Tab)" aria-label="展开算心墨迹工具栏">${BRAND_LOGO_SVG}</button>
      </div>
    `;

    this.barEl = this.shadow.getElementById("bar");
    this.layoutPanelEl = this.shadow.getElementById("layout-panel");
    this.subbarEl = this.shadow.getElementById("subbar");
    this.morePanelEl = this.shadow.getElementById("more-panel");
    this.modeTriggerEl = this.shadow.getElementById("mode-trigger");
    this.subbarTriggerEl = this.shadow.getElementById("subbar-trigger");
    this.moreTriggerEl = this.shadow.getElementById("more-trigger");
    this.widthDotEl = this.shadow.getElementById("width-dot");
    this.widthLabelEl = this.shadow.getElementById("width-label");
    this.expandBtn = this.shadow.getElementById("expand-btn");
    this.dragHandleEl = this.shadow.getElementById("drag-handle");
    this.toastEl = this.shadow.getElementById("toast");
    this.swatchesEl = this.shadow.getElementById("swatches");
    this.pageIndEl = this.shadow.getElementById("page-ind");
    this.zoomIndEl = this.shadow.getElementById("zoom-ind");

    this.panels = {
      layout: { el: this.layoutPanelEl, trigger: this.modeTriggerEl },
      subbar: { el: this.subbarEl, trigger: this.subbarTriggerEl },
      more: { el: this.morePanelEl, trigger: this.moreTriggerEl }
    };

    this.shadow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "toggleCollapse") {
        this.toggleCollapse();
        return;
      }
      if (act === "toggleLayoutPanel") {
        this.togglePanel("layout");
        return;
      }
      if (act === "toggleSubbar") {
        this.togglePanel("subbar");
        return;
      }
      if (act === "toggleMorePanel") {
        this.togglePanel("more");
        return;
      }
      if (act === "cycleWidth") {
        const nextWidth = getNextPenWidth(this.currentPenWidth);
        this.onAction(`width:${nextWidth}`);
        return;
      }
      if (btn.dataset.autoclose) {
        this.closeAllPanels();
      }
      this.onAction(act);
    });

    this.onDocPointerDown = (e) => {
      if (e.composedPath && e.composedPath().includes(this.hostEl)) return;
      if (this.layoutPanelEl.classList.contains("open") || this.morePanelEl.classList.contains("open")) {
        this.layoutPanelEl.classList.remove("open");
        this.morePanelEl.classList.remove("open");
        this.syncPanelTriggers();
      }
    };
    window.addEventListener("pointerdown", this.onDocPointerDown, true);

    this.bindDragSnap();
    document.body.appendChild(this.hostEl);
  }

  togglePanel(name) {
    const target = this.panels[name];
    if (!target) return;
    const willOpen = !target.el.classList.contains("open");
    this.closeAllPanels();
    if (willOpen) {
      target.el.classList.add("open");
    }
    this.syncPanelTriggers();
  }

  closeAllPanels() {
    for (const p of Object.values(this.panels)) {
      p.el.classList.remove("open");
    }
    this.syncPanelTriggers();
  }

  syncPanelTriggers() {
    for (const p of Object.values(this.panels)) {
      p.trigger.classList.toggle("panel-open", p.el.classList.contains("open"));
    }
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
    if (this.collapsed) this.closeAllPanels();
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

    const modeLabel = MODE_LABELS[state.mode] || "分屏";
    this.modeTriggerEl.textContent = `${modeLabel}${state.whiteboardLocked ? "🔒" : ""}▾`;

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

    this.subbarTriggerEl.classList.toggle("active", SUBBAR_TOOLS.has(state.tool));
    this.moreTriggerEl.classList.toggle("active", Boolean(state.hudVisible));

    setActive("paper:dot", state.paperTemplate === "dot");
    setActive("paper:grid", state.paperTemplate === "grid");
    setActive("paper:ruled", state.paperTemplate === "ruled");
    setActive("paper:blank", state.paperTemplate === "blank");
    setActive("paper:chalkboard", state.paperTemplate === "chalkboard");
    setActive("toggleTimer", state.timerVisible);

    this.currentPenWidth = state.penWidth;
    const widthMeta = PEN_WIDTH_LEVELS.find((w) => w.value === state.penWidth) || PEN_WIDTH_LEVELS[1];
    this.widthDotEl.style.width = `${widthMeta.dotSize}px`;
    this.widthDotEl.style.height = `${widthMeta.dotSize}px`;
    this.widthLabelEl.textContent = widthMeta.label;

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
    window.removeEventListener("pointerdown", this.onDocPointerDown, true);
    this.hostEl.remove();
  }
}
