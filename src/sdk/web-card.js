// SPDX-License-Identifier: Apache-2.0

/**
 * G12 Interactive WebCard Overlay Controller (Section 9.2).
 * Manages at most 1 active WebCard at a time:
 * - 44px capsule header (URL bar, Back/Forward/Reload, Annotate toggle, Expand/Restore, New Tab, Finish)
 * - Live <iframe> for embeddable / same-origin pages + graceful static fallback for X-Frame-Options/CSP sites
 * - Per-URL card-local annotation canvas (content-coordinate strokes, card-only eraser, zero double-baking)
 */

import { WEB_CARD_HEADER_H } from "./shapes.js";

export class WebCardController {
  constructor(options) {
    this.containerEl = options.containerEl;
    this.worldToScreen = options.worldToScreen;
    this.getZoom = options.getZoom;
    this.getToolConfig = options.getToolConfig;
    this.onCommitCard = options.onCommitCard || (() => {});

    this.activeCard = null;
    this.expandedOrigin = null;
    this.annotateMode = false;
    this.wrapEl = null;
    this.iframeEl = null;
    this.annCanvas = null;
    this.annCtx = null;
    this.urlInput = null;
    this.statusEl = null;
    this.activeStroke = null;
    this.history = [];
    this.historyIndex = -1;
  }

  isActive() {
    return Boolean(this.activeCard && this.wrapEl);
  }

  getActiveCardId() {
    return this.activeCard ? this.activeCard.id : null;
  }

  activate(card) {
    if (!card || card.type !== "web-card") return;
    if (this.activeCard?.id === card.id) {
      this.syncBounds();
      return;
    }
    this.deactivate();

    this.activeCard = card;
    this.expandedOrigin = null;
    this.annotateMode = false;
    this.history = card.url ? [card.url] : [];
    this.historyIndex = this.history.length - 1;

    const wrap = document.createElement("div");
    wrap.className = "sx-webcard-overlay";
    wrap.style.cssText =
      "position:absolute;z-index:22;display:flex;flex-direction:column;border-radius:10px;" +
      "overflow:hidden;box-shadow:0 12px 32px rgba(15,23,42,0.32);border:2px solid #2563eb;background:#fff;";
    wrap.addEventListener("pointerdown", (e) => e.stopPropagation());
    wrap.addEventListener("wheel", (e) => e.stopPropagation());

    const header = document.createElement("div");
    header.style.cssText =
      `height:${WEB_CARD_HEADER_H}px;display:flex;align-items:center;gap:4px;padding:0 8px;` +
      "background:#0f172a;color:#f8fafc;font-size:12px;flex-shrink:0;user-select:none;";

    const btnCss =
      "border:1px solid rgba(148,163,184,0.3);background:rgba(255,255,255,0.08);color:#f8fafc;" +
      "border-radius:6px;padding:3px 7px;font-size:11px;cursor:pointer;white-space:nowrap;";

    const mkBtn = (label, title, onClick) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.title = title;
      b.style.cssText = btnCss;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick(b);
      });
      return b;
    };

    const backBtn = mkBtn("◀", "后退", () => this.goHistory(-1));
    const fwdBtn = mkBtn("▶", "前进", () => this.goHistory(1));
    const reloadBtn = mkBtn("↻", "刷新", () => this.navigate(this.activeCard.url, false));

    const urlInput = document.createElement("input");
    urlInput.type = "text";
    urlInput.value = card.url || "";
    urlInput.placeholder = "输入互动课件网址 (https://...)";
    urlInput.style.cssText =
      "flex:1;min-width:80px;height:26px;border-radius:6px;border:1px solid rgba(148,163,184,0.35);" +
      "background:#1e293b;color:#f8fafc;padding:0 8px;font-size:12px;outline:none;";
    urlInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        this.navigate(urlInput.value.trim(), true);
      }
    });
    this.urlInput = urlInput;

    const annBtn = mkBtn("批注:关", "在卡片内容区开启/关闭批注", (b) => {
      this.annotateMode = !this.annotateMode;
      b.textContent = this.annotateMode ? "批注:开" : "批注:关";
      b.style.background = this.annotateMode ? "#16a34a" : "rgba(255,255,255,0.08)";
      if (this.annCanvas) {
        this.annCanvas.style.pointerEvents = this.annotateMode ? "auto" : "none";
      }
    });

    const expandBtn = mkBtn("展开", "放大/还原卡片尺寸", (b) => {
      if (!this.expandedOrigin) {
        this.expandedOrigin = {
          x: this.activeCard.x,
          y: this.activeCard.y,
          width: this.activeCard.width,
          height: this.activeCard.height
        };
        this.activeCard.width = Math.max(this.activeCard.width, 1080);
        this.activeCard.height = Math.max(this.activeCard.height, 700);
        b.textContent = "还原";
      } else {
        Object.assign(this.activeCard, this.expandedOrigin);
        this.expandedOrigin = null;
        b.textContent = "展开";
      }
      this.syncBounds();
      this.onCommitCard(this.activeCard);
    });

    const extBtn = mkBtn("新标签", "若网站拒绝嵌入，在新标签页打开", () => {
      if (this.activeCard?.url) window.open(this.activeCard.url, "_blank", "noopener");
    });

    const doneBtn = mkBtn("结束", "结束交互并保存卡片状态 (Esc)", () => {
      this.deactivate();
    });
    doneBtn.style.background = "#2563eb";

    header.append(backBtn, fwdBtn, reloadBtn, urlInput, annBtn, expandBtn, extBtn, doneBtn);

    const body = document.createElement("div");
    body.style.cssText = "position:relative;flex:1;min-height:0;background:#f8fafc;overflow:hidden;";

    const iframe = document.createElement("iframe");
    iframe.style.cssText = "width:100%;height:100%;border:none;display:block;background:#fff;";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups");
    this.iframeEl = iframe;

    const statusEl = document.createElement("div");
    statusEl.style.cssText =
      "position:absolute;bottom:6px;left:8px;right:8px;padding:4px 8px;border-radius:6px;" +
      "background:rgba(15,23,42,0.82);color:#e2e8f0;font-size:11px;display:none;pointer-events:none;";
    this.statusEl = statusEl;

    const annCanvas = document.createElement("canvas");
    annCanvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;cursor:crosshair;";
    this.annCanvas = annCanvas;
    this.annCtx = annCanvas.getContext("2d");

    this.bindAnnotationCanvas(annCanvas);

    body.append(iframe, annCanvas, statusEl);
    wrap.append(header, body);
    this.wrapEl = wrap;
    this.containerEl.appendChild(wrap);

    this.syncBounds();
    if (card.url) {
      this.navigate(card.url, false);
    }
  }

  bindAnnotationCanvas(canvas) {
    const getPt = (e) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: e.clientX - r.left + (this.activeCard?.scrollX || 0),
        y: e.clientY - r.top + (this.activeCard?.scrollY || 0)
      };
    };

    canvas.addEventListener("pointerdown", (e) => {
      if (!this.activeCard || !this.annotateMode || e.button !== 0) return;
      e.stopPropagation();
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      const cfg = this.getToolConfig();
      const pt = getPt(e);

      if (cfg.tool === "eraser") {
        const key = this.activeCard.url || "__blank__";
        const list = this.activeCard.annotationsByUrl[key] || [];
        const before = list.length;
        const rSq = (cfg.eraserRadius || 16) ** 2;
        this.activeCard.annotationsByUrl[key] = list.filter(
          (st) => !st.points.some((p) => (p.x - pt.x) ** 2 + (p.y - pt.y) ** 2 <= rSq)
        );
        if (this.activeCard.annotationsByUrl[key].length !== before) {
          this.renderCardAnnotations();
          this.onCommitCard(this.activeCard);
        }
        return;
      }

      this.activeStroke = {
        id: `wcst_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        color: cfg.tool === "highlighter" ? cfg.color : (cfg.color || "#dc2626"),
        width: cfg.tool === "highlighter" ? Math.max(14, cfg.width || 18) : (cfg.width || 3),
        alpha: cfg.tool === "highlighter" ? 0.36 : 1,
        points: [pt]
      };
      this.renderCardAnnotations();
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!this.activeStroke) return;
      this.activeStroke.points.push(getPt(e));
      this.renderCardAnnotations();
    });

    const end = () => {
      if (!this.activeStroke || !this.activeCard) return;
      const key = this.activeCard.url || "__blank__";
      if (!this.activeCard.annotationsByUrl) this.activeCard.annotationsByUrl = {};
      if (!Array.isArray(this.activeCard.annotationsByUrl[key])) {
        this.activeCard.annotationsByUrl[key] = [];
      }
      this.activeCard.annotationsByUrl[key].push(this.activeStroke);
      this.activeStroke = null;
      this.renderCardAnnotations();
      this.onCommitCard(this.activeCard);
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  goHistory(delta) {
    const nextIdx = this.historyIndex + delta;
    if (nextIdx < 0 || nextIdx >= this.history.length) return;
    this.historyIndex = nextIdx;
    this.navigate(this.history[nextIdx], false);
  }

  navigate(rawUrl, pushHistory = true) {
    if (!this.activeCard || !this.iframeEl) return;
    let url = String(rawUrl || "").trim();
    if (url && !/^https?:\/\//i.test(url) && !url.startsWith("/")) {
      url = `https://${url}`;
    }

    // Save current scroll before switching URL (Section 9.2 rule 2)
    this.syncScrollFromSameOrigin();

    this.activeCard.url = url;
    if (this.urlInput) this.urlInput.value = url;
    if (pushHistory && url) {
      this.history = this.history.slice(0, this.historyIndex + 1);
      this.history.push(url);
      this.historyIndex = this.history.length - 1;
    }

    if (!url) {
      this.iframeEl.src = "about:blank";
      this.renderCardAnnotations();
      return;
    }

    const expectedCardId = this.activeCard.id;
    const expectedUrl = url;
    this.iframeEl.onload = () => {
      if (!this.activeCard || this.activeCard.id !== expectedCardId || this.activeCard.url !== expectedUrl) {
        return; // Ignore stale load callbacks!
      }
      try {
        const doc = this.iframeEl.contentDocument;
        if (doc?.title) this.activeCard.title = doc.title;
        if (doc?.documentElement && (this.activeCard.scrollX || this.activeCard.scrollY)) {
          this.iframeEl.contentWindow?.scrollTo(this.activeCard.scrollX, this.activeCard.scrollY);
        }
        this.iframeEl.contentWindow?.addEventListener("scroll", () => {
          this.syncScrollFromSameOrigin();
          this.renderCardAnnotations();
        }, { passive: true });
        if (this.statusEl) this.statusEl.style.display = "none";
      } catch {
        // Cross-origin page: cannot inspect scroll/title, show unobtrusive hint
        if (this.statusEl) {
          this.statusEl.textContent = "若此页面因安全策略无法内嵌显示，可点击右上角「新标签」打开或截图贴入白板";
          this.statusEl.style.display = "block";
        }
      }
      this.renderCardAnnotations();
      this.onCommitCard(this.activeCard);
    };

    this.iframeEl.src = url;
    this.renderCardAnnotations();
    this.onCommitCard(this.activeCard);
  }

  syncScrollFromSameOrigin() {
    if (!this.activeCard || !this.iframeEl) return;
    try {
      const win = this.iframeEl.contentWindow;
      if (win) {
        this.activeCard.scrollX = win.scrollX || 0;
        this.activeCard.scrollY = win.scrollY || 0;
      }
    } catch {
      // Cross-origin: keep existing scroll state
    }
  }

  syncBounds() {
    if (!this.activeCard || !this.wrapEl) return;
    const tl = this.worldToScreen(this.activeCard.x, this.activeCard.y);
    const zoom = this.getZoom();
    const w = Math.max(260, Math.round(this.activeCard.width * zoom));
    const h = Math.max(180, Math.round(this.activeCard.height * zoom));
    this.wrapEl.style.left = `${Math.round(tl.sx)}px`;
    this.wrapEl.style.top = `${Math.round(tl.sy)}px`;
    this.wrapEl.style.width = `${w}px`;
    this.wrapEl.style.height = `${h}px`;

    if (this.annCanvas) {
      const bodyH = Math.max(20, h - WEB_CARD_HEADER_H);
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      this.annCanvas.width = Math.round(w * dpr);
      this.annCanvas.height = Math.round(bodyH * dpr);
      this.renderCardAnnotations();
    }
  }

  renderCardAnnotations() {
    if (!this.annCanvas || !this.annCtx || !this.activeCard) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const ctx = this.annCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.annCanvas.width / dpr, this.annCanvas.height / dpr);

    const key = this.activeCard.url || "__blank__";
    const list = this.activeCard.annotationsByUrl?.[key] || [];
    const all = this.activeStroke ? [...list, this.activeStroke] : list;
    if (all.length === 0) return;

    ctx.save();
    ctx.translate(-(this.activeCard.scrollX || 0), -(this.activeCard.scrollY || 0));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const st of all) {
      if (!st.points || st.points.length === 0) continue;
      ctx.strokeStyle = st.color || "#dc2626";
      ctx.lineWidth = st.width || 3;
      ctx.globalAlpha = st.alpha ?? 1;
      ctx.beginPath();
      ctx.moveTo(st.points[0].x, st.points[0].y);
      for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x, st.points[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  deactivate() {
    if (!this.activeCard) return;
    this.syncScrollFromSameOrigin();
    const card = this.activeCard;
    if (this.expandedOrigin) {
      Object.assign(card, this.expandedOrigin);
      this.expandedOrigin = null;
    }
    this.activeCard = null;
    this.activeStroke = null;
    this.annotateMode = false;
    if (this.wrapEl) {
      this.wrapEl.remove();
      this.wrapEl = null;
    }
    this.iframeEl = null;
    this.annCanvas = null;
    this.annCtx = null;
    this.urlInput = null;
    this.statusEl = null;
    this.onCommitCard(card);
  }

  destroy() {
    this.deactivate();
  }
}
