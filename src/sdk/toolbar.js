// SPDX-License-Identifier: Apache-2.0

export const PEN_COLORS = [
  { id: "red", hex: "#FF4D4F", label: "朱红 (1)" },
  { id: "blue", hex: "#1677FF", label: "蔚蓝 (2)" },
  { id: "green", hex: "#10B981", label: "翡翠 (3)" },
  { id: "amber", hex: "#F59E0B", label: "明黄 (4)" },
  { id: "orange", hex: "#F97316", label: "落日 (5)" }
];

export const PERMANENT_BW_COLORS = [
  { id: "black", hex: "#000000", label: "纯黑（白板推荐）" },
  { id: "white", hex: "#FFFFFF", label: "纯白（黑板推荐）" }
];

export const HL_COLORS = [
  { id: "yellow", hex: "#fde047", label: "黄 (1)" },
  { id: "lime", hex: "#86efac", label: "绿 (2)" },
  { id: "pink", hex: "#f9a8d4", label: "粉 (3)" }
];

export const CATEGORY_WIDTH_PRESETS = {
  pen: [2.2, 4.0, 6.5, 11.0],
  shape: [1.8, 2.6, 4.0, 6.0],
  algo: [1.5, 2.0, 3.0, 4.5]
};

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

const PEN_TOOL_SET = new Set(["pen", "highlighter", "laser"]);
const SHAPE_TOOL_SET = new Set(["line", "arrow", "rect", "diamond", "ellipse", "text"]);
const ALGO_TOOL_SET = new Set(["array", "matrix", "graph-node", "step-badge"]);

const ORIENTATION_STORAGE_KEY = "suanxin_ink_toolbar_orientation_v1";
const RENDER_MODE_STORAGE_KEY = "suanxin_ink_toolbar_render_mode_v1";

/**
 * Generates a crisp vector SVG shell for the "灵动笔型 (Pen)" toolbar appearance
 * in either horizontal (nib pointing right) or vertical (nib pointing down) orientation.
 */
export function buildPenShellSvg(w, h, orientation = "horizontal", opts = {}) {
  const width = Math.max(40, Math.round(w));
  const height = Math.max(40, Math.round(h));
  const fillColor = opts.fillColor || "rgba(19, 22, 30, 0.96)";
  const nibColor = opts.nibColor || "#FF4D4F";
  const strokeColor = opts.strokeColor || "rgba(255, 255, 255, 0.16)";
  const strokeWidth = opts.strokeWidth || 1.1;
  const clipId = opts.clipId || "sx-pen-clip";

  const pad = 1;
  const rCap = 9;
  const rTip = 5.2;

  let bodyPath = "";
  let nibRect = "";

  if (orientation === "vertical") {
    const nibLen = Math.min(38, Math.max(22, Math.round(height * 0.085)));
    const bodyEnd = height - nibLen;
    const cx = width / 2;
    const tipY = height - pad;
    const tipArcY = tipY - rTip;
    bodyPath = [
      `M ${pad + rCap} ${pad}`,
      `L ${width - pad - rCap} ${pad}`,
      `Q ${width - pad} ${pad} ${width - pad} ${pad + rCap}`,
      `L ${width - pad} ${bodyEnd}`,
      `C ${width - pad} ${bodyEnd + nibLen * 0.48} ${cx + rTip * 1.35} ${tipArcY - 4} ${cx + rTip} ${tipArcY}`,
      `A ${rTip} ${rTip} 0 0 1 ${cx - rTip} ${tipArcY}`,
      `C ${cx - rTip * 1.35} ${tipArcY - 4} ${pad} ${bodyEnd + nibLen * 0.48} ${pad} ${bodyEnd}`,
      `L ${pad} ${pad + rCap}`,
      `Q ${pad} ${pad} ${pad + rCap} ${pad} Z`
    ].join(" ");
    const nibTipHeight = Math.round(rTip + 8);
    nibRect = `<rect x="0" y="${height - nibTipHeight}" width="${width}" height="${nibTipHeight + 1}" fill="${nibColor}"/>`;
  } else {
    const nibLen = Math.min(38, Math.max(22, Math.round(width * 0.085)));
    const bodyEnd = width - nibLen;
    const cy = height / 2;
    const tipX = width - pad;
    const tipArcX = tipX - rTip;
    bodyPath = [
      `M ${pad + rCap} ${pad}`,
      `L ${bodyEnd} ${pad}`,
      `C ${bodyEnd + nibLen * 0.48} ${pad} ${tipArcX - 4} ${cy - rTip * 1.35} ${tipArcX} ${cy - rTip}`,
      `A ${rTip} ${rTip} 0 0 1 ${tipArcX} ${cy + rTip}`,
      `C ${tipArcX - 4} ${cy + rTip * 1.35} ${bodyEnd + nibLen * 0.48} ${height - pad} ${bodyEnd} ${height - pad}`,
      `L ${pad + rCap} ${height - pad}`,
      `Q ${pad} ${height - pad} ${pad} ${height - pad - rCap}`,
      `L ${pad} ${pad + rCap}`,
      `Q ${pad} ${pad} ${pad + rCap} ${pad} Z`
    ].join(" ");
    const nibTipWidth = Math.round(rTip + 8);
    nibRect = `<rect x="${width - nibTipWidth}" y="0" width="${nibTipWidth + 1}" height="${height}" fill="${nibColor}"/>`;
  }

  return `<svg class="pen-shell-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="none" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><clipPath id="${clipId}"><path d="${bodyPath}"/></clipPath></defs>
    <path d="${bodyPath}" fill="${fillColor}"/>
    <g clip-path="url(#${clipId})">${nibRect}</g>
    <path d="${bodyPath}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}"/>
  </svg>`;
}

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
 * Pure helper to determine whether a pointerdown event path should dismiss open toolbar panels.
 * Returns true when clicking any blank area (page, canvas, transparent space around popover,
 * toolbar gaps, or non-panel buttons) and false when clicking inside the open panel or any panel trigger.
 */
export function shouldDismissPanelsForPath(path, panels, openPanelName) {
  if (!openPanelName) return false;
  const openPanel = panels[openPanelName];
  if (openPanel && (path.includes(openPanel.el) || path.includes(openPanel.trigger))) {
    return false;
  }
  for (const panel of Object.values(panels)) {
    if (path.includes(panel.trigger)) return false;
  }
  return true;
}

/**
 * Pure helper to resolve a trigger click while supporting hover-opened panels:
 * - Clicking a closed panel opens it pinned ("open").
 * - Clicking a panel just opened by hover within the grace window pins it open ("promote") instead of flickering shut.
 * - Otherwise toggles it closed ("close").
 */
export function resolvePanelClickAction(state, targetName, now, hoverPromoteWindowMs = 280) {
  if (state.openPanelName !== targetName) return "open";
  if (state.panelOpenedBy === "hover" && now - (state.panelOpenedAt || 0) <= hoverPromoteWindowMs) {
    return "promote";
  }
  return "close";
}

/**
 * Pure helper to anchor a popover directly above/below (horizontal) or beside (vertical)
 * its own trigger button, clamped cleanly inside the viewport.
 */
export function computePopoverPosition(barRect, triggerRect, panelSize, viewport, orientation = "horizontal", opts = {}) {
  const gap = opts.gap ?? 8;
  const margin = opts.margin ?? 8;
  const pw = Math.max(0, panelSize.width || 0);
  const ph = Math.max(0, panelSize.height || 0);

  if (orientation === "vertical") {
    const trigCy = triggerRect.top + triggerRect.height / 2;
    const idealTop = trigCy - ph / 2;
    const maxTop = Math.max(margin, viewport.height - ph - margin);
    const clampedTop = Math.max(margin, Math.min(maxTop, idealTop));
    const relTop = Math.round(clampedTop - barRect.top);
    const spaceLeft = barRect.left;
    const spaceRight = viewport.width - barRect.right;
    const openRight = spaceLeft < pw + gap + margin && spaceRight >= spaceLeft;
    return {
      placement: openRight ? "right" : "left",
      top: relTop,
      left: openRight ? Math.round(barRect.width + gap) : null,
      right: openRight ? null : Math.round(barRect.width + gap),
      bottom: null
    };
  }

  const trigCx = triggerRect.left + triggerRect.width / 2;
  const idealLeft = trigCx - pw / 2;
  const maxLeft = Math.max(margin, viewport.width - pw - margin);
  const clampedLeft = Math.max(margin, Math.min(maxLeft, idealLeft));
  const relLeft = Math.round(clampedLeft - barRect.left);
  const spaceAbove = barRect.top;
  const spaceBelow = viewport.height - barRect.bottom;
  const openBelow = spaceAbove < ph + gap + margin && spaceBelow > spaceAbove;
  return {
    placement: openBelow ? "bottom" : "top",
    left: relLeft,
    right: null,
    top: openBelow ? Math.round(barRect.height + gap) : null,
    bottom: openBelow ? null : Math.round(barRect.height + gap)
  };
}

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

const ICONS = {
  split: `<svg class="ico" viewBox="0 0 16 16"><rect x="2" y="2.5" width="12" height="11" rx="2"/><line x1="8" y1="2.5" x2="8" y2="13.5"/></svg>`,
  web: `<svg class="ico" viewBox="0 0 16 16"><rect x="2" y="2.5" width="12" height="11" rx="2"/><line x1="2" y1="5.5" x2="14" y2="5.5"/></svg>`,
  whiteboard: `<svg class="ico" viewBox="0 0 16 16"><rect x="2" y="2.5" width="12" height="11" rx="2"/><circle cx="6" cy="8" r="0.8" fill="currentColor" stroke="none"/><circle cx="10" cy="8" r="0.8" fill="currentColor" stroke="none"/></svg>`,
  passthrough: `<svg class="ico" viewBox="0 0 16 16"><rect x="4.5" y="2" width="7" height="12" rx="3.5"/><line x1="8" y1="4.5" x2="8" y2="7.2"/></svg>`,
  select: `<svg class="ico" viewBox="0 0 16 16"><path d="M3.5 2.5L12.5 8L8.4 9.1L6.8 13.2L3.5 2.5Z"/></svg>`,
  pen: `<svg class="ico" viewBox="0 0 16 16"><path d="M11.8 2.6L13.4 4.2L5.6 12L2.8 13.2L4 10.4L11.8 2.6Z"/></svg>`,
  highlighter: `<svg class="ico" viewBox="0 0 16 16"><path d="M10.8 2.4L13.6 5.2L7 11.8L3.2 12.6L4.2 9L10.8 2.4Z"/><line x1="2.5" y1="13.5" x2="13.5" y2="13.5"/></svg>`,
  laser: `<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="4.8"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/><line x1="8" y1="1.5" x2="8" y2="3.2"/><line x1="8" y1="12.8" x2="8" y2="14.5"/><line x1="1.5" y1="8" x2="3.2" y2="8"/><line x1="12.8" y1="8" x2="14.5" y2="8"/></svg>`,
  eraser: `<svg class="ico" viewBox="0 0 16 16"><path d="M6.2 13H13.5M4.4 13L2.2 10.8C1.7 10.3 1.7 9.5 2.2 9L8.2 3C8.7 2.5 9.5 2.5 10 3L13 6C13.5 6.5 13.5 7.3 13 7.8L7.8 13H4.4Z"/><line x1="6.4" y1="5.2" x2="10.8" y2="9.6"/></svg>`,
  rect: `<svg class="ico" viewBox="0 0 16 16"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/></svg>`,
  ellipse: `<svg class="ico" viewBox="0 0 16 16"><ellipse cx="8" cy="8" rx="5.8" ry="4.5"/></svg>`,
  arrow: `<svg class="ico" viewBox="0 0 16 16"><line x1="3" y1="13" x2="12.8" y2="3.2"/><polyline points="7.5,3.2 12.8,3.2 12.8,8.5"/></svg>`,
  line: `<svg class="ico" viewBox="0 0 16 16"><line x1="2.8" y1="13.2" x2="13.2" y2="2.8"/></svg>`,
  diamond: `<svg class="ico" viewBox="0 0 16 16"><polygon points="8,2.2 13.8,8 8,13.8 2.2,8"/></svg>`,
  text: `<svg class="ico" viewBox="0 0 16 16"><path d="M3.2 4V3H12.8V4M8 3V13M5.8 13H10.2"/></svg>`,
  array: `<svg class="ico" viewBox="0 0 16 16"><rect x="1.8" y="5" width="12.4" height="6" rx="1"/><line x1="6" y1="5" x2="6" y2="11"/><line x1="10" y1="5" x2="10" y2="11"/></svg>`,
  matrix: `<svg class="ico" viewBox="0 0 16 16"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.2"/><line x1="6.1" y1="2.8" x2="6.1" y2="13.2"/><line x1="9.9" y1="2.8" x2="9.9" y2="13.2"/><line x1="2.2" y1="6.3" x2="13.8" y2="6.3"/><line x1="2.2" y1="9.7" x2="13.8" y2="9.7"/></svg>`,
  "graph-node": `<svg class="ico" viewBox="0 0 16 16"><circle cx="5" cy="5.5" r="2.5"/><circle cx="11.5" cy="11" r="2.5"/><line x1="7" y1="7" x2="9.6" y2="9.3"/></svg>`,
  "step-badge": `<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><path d="M7.2 5.8L8.3 5V11"/></svg>`,
  undo: `<svg class="ico" viewBox="0 0 16 16"><path d="M5.5 4.2L2.5 7L5.5 9.8"/><path d="M2.8 7H9.8C11.9 7 13.5 8.5 13.5 10.4C13.5 12 12.2 13 10.4 13H7.5"/></svg>`,
  pages: `<svg class="ico" viewBox="0 0 16 16"><rect x="3" y="2" width="10" height="12" rx="1.5"/><line x1="5.5" y1="5.8" x2="10.5" y2="5.8"/><line x1="5.5" y1="8.8" x2="9.2" y2="8.8"/></svg>`,
  more: `<svg class="ico" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.3" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor" stroke="none"/></svg>`
};

const TOOL_BADGES = {
  pen: "P",
  highlighter: "H",
  laser: "K",
  rect: "R",
  ellipse: "O",
  arrow: "A",
  line: "L",
  diamond: "D",
  text: "T",
  array: "S",
  matrix: "G",
  "graph-node": "N",
  "step-badge": "#"
};

const MODE_BADGES = {
  web: "网",
  split: "分",
  whiteboard: "板"
};

function readSavedOrientation() {
  try {
    const v = localStorage.getItem(ORIENTATION_STORAGE_KEY);
    if (v === "vertical" || v === "horizontal") return v;
  } catch {}
  return "horizontal";
}

function saveOrientation(orientation) {
  try {
    localStorage.setItem(ORIENTATION_STORAGE_KEY, orientation);
  } catch {}
}

function readSavedRenderMode() {
  try {
    const v = localStorage.getItem(RENDER_MODE_STORAGE_KEY);
    if (v === "pen" || v === "standard") return v;
  } catch {}
  return "pen";
}

function saveRenderMode(mode) {
  try {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, mode);
  } catch {}
}

/**
 * Shadow DOM isolated floating classroom toolbar (Web SDK Iconic Edition).
 * Features:
 * - Matte obsidian design tokens + 16px linear SVG icons with 9px shortcut badges
 * - Two-stage combo buttons (Pen / Shape / Algo) with last-tool memory & right-click menu
 * - Amber passthrough warning (#F59E0B) across dock border, toggle button, and orb ring
 * - Single-click logo to collapse into a draggable 42x42 glowing orb; double-click to toggle Horizontal/Vertical
 * - Category-independent width presets & permanent pure black/white swatches
 */
export class ShadowToolbar {
  constructor(options) {
    this.onAction = options.onAction || (() => {});
    this.showExit = Boolean(options.showExit);
    this.collapsed = false;
    this.orientation = options.initialOrientation || readSavedOrientation();
    this.renderMode = options.initialRenderMode || readSavedRenderMode(); // "pen" | "standard"
    this.verticalSide = "right"; // "right" | "left"
    this.activeInkColor = "#FF4D4F";
    this.isPassthroughWarn = false;
    this.lastPenTool = "pen";
    this.lastShapeTool = "rect";
    this.lastAlgoTool = "array";
    this.currentTool = "pen";
    this.currentCategory = "pen";
    this.currentWidth = 4;
    this.dragState = null;
    this.lastLogoClick = { t: 0, x: 0, y: 0 };
    this.singleClickTimer = null;
    this.lastToggleTs = 0;
    this.toastTimer = null;
    this.openPanelName = null;
    this.panelOpenedBy = null; // "hover" | "click" | null
    this.panelOpenedAt = 0;
    this.hoverOpenTimer = null;
    this.hoverCloseTimer = null;

    this.hostEl = document.createElement("div");
    this.hostEl.className = "suanxin-ink-toolbar-host";
    this.hostEl.style.position = "fixed";
    this.hostEl.style.zIndex = "2147483000";
    this.hostEl.style.pointerEvents = "none";

    this.shadow = this.hostEl.attachShadow({ mode: "open" });
    this.shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          pointer-events: none;
          --sx-dock-bg: rgba(19, 22, 30, 0.96);
          --sx-popover-bg: rgba(18, 21, 29, 0.98);
          --sx-surface-elevated: #191D27;
          --sx-state-hover: rgba(255, 255, 255, 0.08);
          --sx-state-pressed: rgba(255, 255, 255, 0.16);
          --sx-border-subtle: rgba(255, 255, 255, 0.09);
          --sx-border-default: rgba(255, 255, 255, 0.15);
          --sx-border-strong: rgba(255, 255, 255, 0.28);
          --sx-accent: #38BDF8;
          --sx-accent-soft: rgba(56, 189, 248, 0.16);
          --sx-accent-border: rgba(56, 189, 248, 0.55);
          --sx-amber: #F59E0B;
          --sx-amber-soft: rgba(245, 158, 11, 0.18);
          --sx-danger: #F43F5E;
          --sx-danger-soft: rgba(244, 63, 94, 0.16);
          --sx-text-primary: #F3F6FC;
          --sx-text-secondary: #A4AFC2;
          --sx-text-muted: #748096;
          --sx-icon-default: rgba(194, 204, 224, 0.95);
          --sx-shadow-dock: 0 2.5px 3px rgba(0,0,0,0.12), 0 6px 12px rgba(0,0,0,0.18), 0 10px 24px rgba(0,0,0,0.16);
          --sx-shadow-popover: 0 3px 5px rgba(0,0,0,0.18), 0 10px 18px rgba(0,0,0,0.22), 0 18px 34px rgba(0,0,0,0.16);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        * { box-sizing: border-box; }
        .wrap {
          display: flex; flex-direction: column; align-items: center; gap: 8px;
          position: relative; pointer-events: none;
        }
        .wrap.vertical { flex-direction: row-reverse; align-items: center; }
        .wrap.vertical.dock-left { flex-direction: row; }

        .toast {
          display: none; position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%);
          background: var(--sx-popover-bg); color: var(--sx-accent);
          border: 1px solid var(--sx-accent-border); border-radius: 999px;
          padding: 5px 14px; font-size: 12px; font-weight: 500;
          box-shadow: var(--sx-shadow-popover); white-space: nowrap; pointer-events: none;
          z-index: 2147483001;
        }
        .toast.below { bottom: auto; top: calc(100% + 10px); }
        .wrap.vertical .toast {
          bottom: auto; left: auto; right: calc(100% + 12px); top: 50%; transform: translateY(-50%);
        }
        .wrap.vertical.dock-left .toast {
          right: auto; left: calc(100% + 12px);
        }

        /* Popover Panels */
        .popover-stack {
          display: contents;
        }
        .subbar {
          display: none; position: absolute; z-index: 20;
          align-items: center; gap: 4px; padding: 7px 9px;
          background: var(--sx-popover-bg); color: var(--sx-text-primary);
          border: 1px solid var(--sx-border-default); border-radius: 12px;
          box-shadow: var(--sx-shadow-popover); backdrop-filter: blur(10px);
          user-select: none; flex-wrap: wrap; max-width: min(92vw, 440px);
        }
        .subbar.open { display: flex; pointer-events: auto; }
        .subbar.col { flex-direction: column; align-items: stretch; min-width: 170px; max-width: 268px; gap: 5px; }
        .sub-row { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
        .sub-row.spread { justify-content: space-between; }
        .sub-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
        .sub-label { font-size: 11px; color: var(--sx-text-muted); padding: 0 3px; white-space: nowrap; }
        .sub-sep { width: 100%; height: 1px; background: var(--sx-border-subtle); margin: 2px 0; }

        /* Primary Dock */
        .bar {
          position: relative; pointer-events: auto;
          display: flex; align-items: center; gap: 3px; padding: 5px 7px;
          background: var(--sx-dock-bg); color: var(--sx-text-primary);
          border: 1px solid var(--sx-border-default); border-radius: 16px;
          box-shadow: var(--sx-shadow-dock); backdrop-filter: blur(10px);
          user-select: none; flex-wrap: nowrap; max-width: 97vw; overflow-x: auto;
          transition: border-color 0.16s ease, box-shadow 0.16s ease;
        }
        .bar > *:not(.pen-shell-layer):not(.pen-nib-grab) { position: relative; z-index: 1; }
        .wrap.vertical .bar {
          flex-direction: column; padding: 7px 5px; max-width: none; max-height: 94vh;
          overflow-x: visible; overflow-y: auto;
        }
        .bar.passthrough-amber {
          border: 1.5px solid var(--sx-amber);
          box-shadow: var(--sx-shadow-dock), 0 0 0 1px rgba(245, 158, 11, 0.25);
        }

        /* 灵动笔型 (Pen Shell Mode) */
        .bar.mode-pen {
          background: transparent; border: none; box-shadow: none;
          backdrop-filter: none; overflow: visible;
          padding: 5px 40px 5px 8px;
          filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.22)) drop-shadow(0 10px 20px rgba(0, 0, 0, 0.24));
        }
        .wrap.vertical .bar.mode-pen {
          padding: 8px 5px 40px 5px;
          overflow: visible;
          max-height: none;
        }
        .bar.mode-pen.passthrough-amber {
          border: none; box-shadow: none;
        }
        .bar.mode-pen .drag-handle {
          width: 28px; height: 28px;
        }
        .cap-sep {
          display: none; flex-shrink: 0; background: rgba(255, 255, 255, 0.14);
        }
        .bar.mode-pen .cap-sep {
          display: block; width: 1px; height: 28px; margin: 0 8px 0 4px;
        }
        .wrap.vertical .bar.mode-pen .cap-sep {
          width: 30px; height: 1px; margin: 4px 0 8px 0;
        }
        .pen-shell-layer {
          position: absolute; inset: 0; pointer-events: none; z-index: 0;
        }
        .pen-shell-svg {
          display: block; width: 100%; height: 100%; overflow: visible;
        }
        .pen-nib-grab {
          display: none; position: absolute; right: 0; top: 0; bottom: 0; width: 40px;
          cursor: grab; touch-action: none; z-index: 2;
        }
        .pen-nib-grab:active { cursor: grabbing; }
        .bar.mode-pen .pen-nib-grab { display: block; }
        .wrap.vertical .bar.mode-pen .pen-nib-grab {
          right: 0; left: 0; top: auto; bottom: 0; width: auto; height: 38px;
        }

        .drag-handle {
          cursor: grab; display: inline-flex; align-items: center; justify-content: center;
          width: 30px; height: 30px; border-radius: 9px;
          touch-action: none; flex-shrink: 0;
          transition: background 0.15s ease, transform 0.15s ease;
        }
        .drag-handle:hover { background: var(--sx-state-hover); }
        .drag-handle:active { cursor: grabbing; transform: scale(0.94); }
        .drag-handle .brand-logo { width: 22px; height: 22px; display: block; pointer-events: none; }

        .sep { width: 1px; height: 20px; background: var(--sx-border-subtle); flex-shrink: 0; margin: 0 2px; }
        .wrap.vertical .sep { width: 20px; height: 1px; margin: 2px 0; }

        /* Dock Icon Buttons */
        button {
          border: 1px solid transparent; background: transparent; color: var(--sx-text-primary);
          border-radius: 8px; font-size: 12px; cursor: pointer;
          white-space: nowrap; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
          transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
        }
        .dock-btn {
          position: relative; width: 36px; height: 38px; padding: 0; flex-shrink: 0;
          color: var(--sx-icon-default); flex-direction: column; gap: 0;
        }
        .wrap.vertical .dock-btn { width: 36px; height: 36px; }
        .dock-btn:hover:not(:disabled) { background: var(--sx-state-hover); color: var(--sx-text-primary); }
        .dock-btn.active {
          background: var(--sx-accent-soft); border-color: var(--sx-accent-border);
          color: var(--sx-text-primary);
        }
        .dock-btn.panel-open:not(.active) {
          background: rgba(255, 255, 255, 0.1); border-color: var(--sx-border-strong);
          color: var(--sx-text-primary);
        }
        .dock-btn.amber-active {
          background: var(--sx-amber-soft); border-color: var(--sx-amber);
          color: var(--sx-amber);
        }
        .dock-btn.amber-active .badge { color: var(--sx-amber); }
        .dock-btn:disabled { opacity: 0.36; cursor: not-allowed; }

        .ico {
          width: 16px; height: 16px; fill: none; stroke: currentColor;
          stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round;
          pointer-events: none; flex-shrink: 0;
        }
        .dock-btn.has-badge .ico { transform: translateY(-4px); }
        .badge {
          position: absolute; bottom: 2px; left: 0; right: 0; text-align: center;
          font-size: 9px; font-weight: 600; line-height: 1; letter-spacing: -0.02em;
          color: var(--sx-text-muted); pointer-events: none;
        }
        .dock-btn.active .badge, .dock-btn:hover .badge { color: var(--sx-text-primary); }
        .sub-dot {
          position: absolute; right: 3.5px; bottom: 3.5px; width: 3px; height: 3px;
          border-radius: 999px; background: var(--sx-text-muted); pointer-events: none;
        }
        .dock-btn.active .sub-dot { background: var(--sx-accent); }

        /* Color + Width live preview dock button */
        .color-orb {
          border-radius: 999px; border: 1.5px solid rgba(255,255,255,0.75);
          pointer-events: none; transition: width 0.12s ease, height 0.12s ease, background 0.12s ease;
        }
        .width-bar {
          width: 14px; border-radius: 999px; background: rgba(226, 232, 240, 0.85);
          margin-top: 3px; pointer-events: none; transition: height 0.12s ease;
        }

        /* Popover Menu Buttons */
        .menu-btn {
          background: var(--sx-surface-elevated); border-color: var(--sx-border-subtle);
          color: var(--sx-text-primary); padding: 6px 9px; font-size: 12px;
          justify-content: flex-start; border-radius: 7px;
        }
        .menu-btn:hover:not(:disabled) { background: var(--sx-state-hover); border-color: var(--sx-border-default); }
        .menu-btn.active {
          background: var(--sx-accent-soft); border-color: var(--sx-accent-border);
          color: var(--sx-text-primary); font-weight: 600;
        }
        .menu-btn.center { justify-content: center; flex: 1; }
        .menu-btn.warn { color: #fda4af; }
        .menu-btn.warn:hover { background: var(--sx-danger-soft); border-color: rgba(244, 63, 94, 0.5); color: var(--sx-danger); }
        .menu-btn:disabled { opacity: 0.36; cursor: not-allowed; }
        .kbd { margin-left: auto; font-size: 10px; color: var(--sx-text-muted); font-family: ui-monospace, monospace; }

        /* Color Swatches */
        .swatches-row { display: flex; align-items: center; gap: 6px; padding: 2px 1px; }
        .swatch {
          width: 24px; height: 24px; border-radius: 999px; padding: 0;
          border: 1.5px solid var(--sx-border-strong); cursor: pointer; flex-shrink: 0;
          transition: transform 0.12s ease, box-shadow 0.12s ease;
        }
        .swatch:hover { transform: scale(1.12); box-shadow: 0 0 0 1.5px rgba(255,255,255,0.65); }
        .swatch.active { box-shadow: 0 0 0 2px var(--sx-dock-bg), 0 0 0 3.6px var(--sx-accent); transform: scale(1.06); }
        .swatch-sep { width: 1px; height: 18px; background: var(--sx-border-subtle); }

        /* Width Dot Buttons */
        .width-row { display: flex; align-items: center; gap: 4px; width: 100%; }
        .w-btn {
          flex: 1; height: 28px; padding: 0; background: var(--sx-surface-elevated);
          border: 1px solid var(--sx-border-subtle); border-radius: 7px; color: var(--sx-text-primary);
        }
        .w-btn:hover { background: var(--sx-state-hover); border-color: var(--sx-border-default); }
        .w-btn.active { background: var(--sx-accent-soft); border-color: var(--sx-accent-border); color: var(--sx-accent); }
        .w-dot { border-radius: 999px; background: currentColor; pointer-events: none; }

        /* Exit Button */
        button.exit-btn {
          flex-shrink: 0; padding: 5px 8px; height: 30px; border-radius: 8px;
          background: rgba(185, 28, 28, 0.92); color: #ffffff;
          border-color: rgba(248, 113, 113, 0.55); font-size: 11px; font-weight: 600;
        }
        button.exit-btn:hover { background: #dc2626; border-color: #fca5a5; }
        .wrap.vertical button.exit-btn { width: 34px; padding: 4px 0; font-size: 11px; }

        /* Collapsed Floating Orb (42x42) */
        button.collapsed-btn {
          width: 42px; height: 42px; padding: 0; border-radius: 999px; pointer-events: auto;
          background: var(--sx-dock-bg); border: 1.6px solid var(--orb-ring, #FF4D4F);
          box-shadow: var(--sx-shadow-dock), 0 0 0 2.5px var(--orb-glow, rgba(255, 77, 79, 0.24));
          display: inline-flex; align-items: center; justify-content: center;
          backdrop-filter: blur(8px); cursor: grab; touch-action: none;
          transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
        }
        button.collapsed-btn:hover {
          transform: scale(1.07);
          box-shadow: var(--sx-shadow-dock), 0 0 0 4px var(--orb-glow-hover, rgba(255, 77, 79, 0.38));
        }
        button.collapsed-btn:active { cursor: grabbing; transform: scale(0.96); }
        button.collapsed-btn .brand-logo { width: 22px; height: 22px; display: block; pointer-events: none; }
      </style>

      <div class="wrap" id="wrap">
        <div class="toast" id="toast"></div>
        <div class="popover-stack" id="popover-stack">
          <!-- 1. Layout & View Popover -->
          <div class="subbar col" id="layout-panel">
            <div class="sub-row">
              <button class="menu-btn center" data-act="mode:web" data-autoclose="1">网页</button>
              <button class="menu-btn center" data-act="mode:split" data-autoclose="1">分屏</button>
              <button class="menu-btn center" data-act="mode:whiteboard" data-autoclose="1">白板</button>
            </div>
            <div class="sub-sep"></div>
            <div class="sub-row">
              <button class="menu-btn center" data-act="swap">左右互换</button>
              <button class="menu-btn center" data-act="lockBoard">锁板</button>
            </div>
          </div>

          <!-- 2. Pen Submenu -->
          <div class="subbar col" id="pen-panel">
            <button class="menu-btn" data-act="tool:pen" data-autoclose="1">${ICONS.pen}<span>手写笔</span><span class="kbd">P</span></button>
            <button class="menu-btn" data-act="tool:highlighter" data-autoclose="1">${ICONS.highlighter}<span>荧光笔</span><span class="kbd">H</span></button>
            <button class="menu-btn" data-act="tool:laser" data-autoclose="1">${ICONS.laser}<span>激光笔</span><span class="kbd">K</span></button>
            <div class="sub-sep"></div>
            <div class="width-row" id="pen-width-row"></div>
            <div class="sub-sep"></div>
            <div class="sub-row">
              <button class="menu-btn center" data-act="toggleSmartShape" title="手绘停顿300ms自动规整为几何图形">智能图形</button>
              <button class="menu-btn center" data-act="toggleTempInk" title="临时墨迹 1.8s 自动淡出（画笔按住 Ctrl 亦可）">临时笔</button>
            </div>
          </div>

          <!-- 3. Shape Submenu -->
          <div class="subbar col" id="shape-panel">
            <div class="sub-grid-2">
              <button class="menu-btn" data-act="tool:rect" data-autoclose="1">${ICONS.rect}<span>矩形</span><span class="kbd">R</span></button>
              <button class="menu-btn" data-act="tool:ellipse" data-autoclose="1">${ICONS.ellipse}<span>椭圆</span><span class="kbd">O</span></button>
              <button class="menu-btn" data-act="tool:arrow" data-autoclose="1">${ICONS.arrow}<span>箭头</span><span class="kbd">A</span></button>
              <button class="menu-btn" data-act="tool:line" data-autoclose="1">${ICONS.line}<span>直线</span><span class="kbd">L</span></button>
              <button class="menu-btn" data-act="tool:diamond" data-autoclose="1">${ICONS.diamond}<span>菱形</span><span class="kbd">D</span></button>
              <button class="menu-btn" data-act="tool:text" data-autoclose="1">${ICONS.text}<span>文字</span><span class="kbd">T</span></button>
            </div>
            <button class="menu-btn" data-act="toggleFillHatch"><span>排线填充</span><span class="kbd">F</span></button>
            <div class="sub-sep"></div>
            <div class="width-row" id="shape-width-row"></div>
          </div>

          <!-- 4. Algorithm Primitives Submenu -->
          <div class="subbar col" id="algo-panel">
            <button class="menu-btn" data-act="tool:array" data-autoclose="1">${ICONS.array}<span>智能数组条</span><span class="kbd">S</span></button>
            <button class="menu-btn" data-act="tool:matrix" data-autoclose="1">${ICONS.matrix}<span>二维矩阵/DP</span><span class="kbd">G</span></button>
            <button class="menu-btn" data-act="tool:graph-node" data-autoclose="1">${ICONS["graph-node"]}<span>图论节点</span><span class="kbd">N</span></button>
            <button class="menu-btn" data-act="tool:step-badge" data-autoclose="1">${ICONS["step-badge"]}<span>步骤徽章</span></button>
            <div class="sub-row">
              <button class="menu-btn center" data-act="insert:web-card" data-autoclose="1">网页卡片</button>
              <button class="menu-btn center" data-act="resetCounters" title="重置节点与步骤编号为 1 (Shift+N)">编号归1</button>
            </div>
            <div class="sub-sep"></div>
            <div class="width-row" id="algo-width-row"></div>
          </div>

          <!-- 5. Color & Category Width Popover -->
          <div class="subbar col" id="color-panel">
            <div class="swatches-row" id="swatches"></div>
            <div class="sub-sep"></div>
            <div class="sub-row spread">
              <span class="sub-label" id="width-cat-label">画笔线宽</span>
              <span class="sub-label" id="width-val-label">4.0px</span>
            </div>
            <div class="width-row" id="color-width-row"></div>
          </div>

          <!-- 6. Page & Paper Submenu -->
          <div class="subbar col" id="page-panel">
            <div class="sub-row spread">
              <button class="menu-btn center" data-act="pagePrev" title="上一页 (PageUp)">‹ 上页</button>
              <span class="sub-label" id="page-ind-full" style="color:var(--sx-text-primary);font-weight:600;">1 / 1</span>
              <button class="menu-btn center" data-act="pageNext" title="下一页 (PageDown)">下页 ›</button>
            </div>
            <div class="sub-row">
              <button class="menu-btn center" data-act="pageAdd">+ 新建页</button>
              <button class="menu-btn center" id="zoom-reset-btn" data-act="zoomReset" title="重置白板缩放至 100%">100%</button>
            </div>
            <div class="sub-sep"></div>
            <span class="sub-label">白板画纸</span>
            <div class="sub-row">
              <button class="menu-btn center" data-act="paper:dot">点阵</button>
              <button class="menu-btn center" data-act="paper:grid">方格</button>
              <button class="menu-btn center" data-act="paper:ruled">横线</button>
              <button class="menu-btn center" data-act="paper:blank">纯白</button>
              <button class="menu-btn center" data-act="paper:chalkboard">黑板</button>
            </div>
          </div>

          <!-- 7. More / Edit / Export / System Popover -->
          <div class="subbar col" id="more-panel" style="min-width:248px;">
            <div class="sub-grid-2">
              <button class="menu-btn" data-act="redo" data-autoclose="1"><span>重做</span><span class="kbd">^Y</span></button>
              <button class="menu-btn" data-act="toggleTimer"><span>课堂倒计时</span></button>
              <button class="menu-btn" data-act="lockImage"><span>锁定选中</span><span class="kbd">^L</span></button>
              <button class="menu-btn" data-act="unlockImages"><span>全部解锁</span></button>
              <button class="menu-btn warn" data-act="clearWeb" data-autoclose="1"><span>清网页批注</span></button>
              <button class="menu-btn warn" data-act="clearBoard" data-autoclose="1"><span>清白板笔迹</span></button>
              <button class="menu-btn" data-act="exportPng" data-autoclose="1"><span>导出 PNG</span></button>
              <button class="menu-btn" data-act="exportBackup" data-autoclose="1"><span>导出备份</span></button>
              <button class="menu-btn" data-act="importBackup" data-autoclose="1"><span>恢复备份</span></button>
              <button class="menu-btn" data-act="toggleHud"><span>OBS 监控</span></button>
            </div>
            <div class="sub-sep"></div>
            <div class="sub-row">
              <button class="menu-btn center" data-act="toggleRenderMode" id="render-mode-btn">外观 · 笔型</button>
              <button class="menu-btn center" data-act="toggleOrientation" id="orient-btn">切换为纵向</button>
            </div>
            <div class="sub-row">
              <button class="menu-btn center" data-act="toggleCollapse">收起工具栏 (Tab)</button>
            </div>
          </div>
        </div>

        <!-- Primary Iconic Floating Dock -->
        <div class="bar" id="bar">
          <div class="pen-shell-layer" id="pen-shell-layer"></div>
          <span class="pen-nib-grab" id="pen-nib-grab" title="拖拽笔尖移动工具栏 · 单击收起 · 双击切换横/纵向"></span>
          <span class="drag-handle" id="drag-handle" title="拖拽移动 · 单击收起 · 双击切换横/纵向" aria-label="算心墨迹拖拽区">${BRAND_LOGO_SVG}</span>
          <div class="cap-sep" aria-hidden="true"></div>

          <!-- Group 1: Mode, Passthrough & Select -->
          <button class="dock-btn has-badge" id="mode-trigger" data-act="togglePanel:layout" title="视图布局（网页 / 分屏 / 白板 / 左右互换 / 锁板）">
            <span id="mode-icon">${ICONS.split}</span>
            <span class="badge" id="mode-badge">分</span>
            <span class="sub-dot"></span>
          </button>
          <button class="dock-btn has-badge" id="web-annot-btn" data-act="toggleWebAnnot" title="网页批注开关 (Alt+W，关闭后左侧网页自由浏览点击，右侧白板照常书写)">
            ${ICONS.passthrough}
            <span class="badge">页</span>
          </button>
          <button class="dock-btn has-badge" data-act="tool:browse" title="选择与框选移动图元 (V，任意工具下按住 Alt+左键也可临时选中)">
            ${ICONS.select}
            <span class="badge">V</span>
          </button>

          <div class="sep"></div>

          <!-- Group 2: Two-Stage Creation Tools -->
          <button class="dock-btn has-badge" id="pen-combo" data-act="combo:pen" data-rclick="pen" title="笔类 (P/H/K，悬停显示菜单，点击切回或切换菜单)">
            <span id="pen-icon">${ICONS.pen}</span>
            <span class="badge" id="pen-badge">P</span>
            <span class="sub-dot"></span>
          </button>
          <button class="dock-btn has-badge" data-act="tool:eraser" title="整笔橡皮擦 (E)">
            ${ICONS.eraser}
            <span class="badge">E</span>
          </button>
          <button class="dock-btn has-badge" id="shape-combo" data-act="combo:shape" data-rclick="shape" title="几何与文字 (R/O/A/L/D/T，悬停显示菜单，点击切回或切换菜单)">
            <span id="shape-icon">${ICONS.rect}</span>
            <span class="badge" id="shape-badge">R</span>
            <span class="sub-dot"></span>
          </button>
          <button class="dock-btn has-badge" id="algo-combo" data-act="combo:algo" data-rclick="algo" title="算法教具 (数组 S / 矩阵 G / 图节点 N，悬停显示菜单，点击切回或切换菜单)">
            <span id="algo-icon">${ICONS.array}</span>
            <span class="badge" id="algo-badge">S</span>
            <span class="sub-dot"></span>
          </button>

          <div class="sep"></div>

          <!-- Group 3: Live Color/Width & Undo -->
          <button class="dock-btn" id="color-trigger" data-act="togglePanel:color" title="颜色与分品类线宽 (1-5 换色，[ / ] 调粗细)">
            <span class="color-orb" id="color-orb" style="width:13px;height:13px;background:#FF4D4F;"></span>
            <span class="width-bar" id="width-bar" style="height:2.2px;"></span>
            <span class="sub-dot"></span>
          </button>
          <button class="dock-btn" data-act="undo" title="撤销上一步 (Ctrl+Z)" aria-label="撤销">
            ${ICONS.undo}
          </button>

          <div class="sep"></div>

          <!-- Group 4: Pages, More & Exit -->
          <button class="dock-btn has-badge" id="page-trigger" data-act="togglePanel:page" title="白板翻页、画纸与缩放管理">
            ${ICONS.pages}
            <span class="badge" id="page-ind">1/1</span>
            <span class="sub-dot"></span>
          </button>
          <button class="dock-btn" id="more-trigger" data-act="togglePanel:more" title="更多操作（重做 / 倒计时 / 锁定 / 清空 / 导出备份 / 切换横纵向）" aria-label="更多">
            ${ICONS.more}
            <span class="sub-dot"></span>
          </button>
          ${this.showExit ? '<button data-act="exit" class="exit-btn" title="退出批注并返回普通页面">退出</button>' : ""}
        </div>

        <button class="collapsed-btn" id="expand-btn" style="display:none;" title="单击展开算心墨迹工具栏 (Tab) · 拖拽移动" aria-label="展开算心墨迹工具栏">${BRAND_LOGO_SVG}</button>
      </div>
    `;

    this.wrapEl = this.shadow.getElementById("wrap");
    this.barEl = this.shadow.getElementById("bar");
    this.expandBtn = this.shadow.getElementById("expand-btn");
    this.dragHandleEl = this.shadow.getElementById("drag-handle");
    this.toastEl = this.shadow.getElementById("toast");
    this.swatchesEl = this.shadow.getElementById("swatches");
    this.pageIndEl = this.shadow.getElementById("page-ind");
    this.pageIndFullEl = this.shadow.getElementById("page-ind-full");
    this.zoomResetBtn = this.shadow.getElementById("zoom-reset-btn");
    this.colorOrbEl = this.shadow.getElementById("color-orb");
    this.widthBarEl = this.shadow.getElementById("width-bar");
    this.widthCatLabelEl = this.shadow.getElementById("width-cat-label");
    this.widthValLabelEl = this.shadow.getElementById("width-val-label");
    this.penWidthRowEl = this.shadow.getElementById("pen-width-row");
    this.shapeWidthRowEl = this.shadow.getElementById("shape-width-row");
    this.algoWidthRowEl = this.shadow.getElementById("algo-width-row");
    this.colorWidthRowEl = this.shadow.getElementById("color-width-row");
    this.webAnnotBtn = this.shadow.getElementById("web-annot-btn");
    this.modeIconEl = this.shadow.getElementById("mode-icon");
    this.modeBadgeEl = this.shadow.getElementById("mode-badge");
    this.penIconEl = this.shadow.getElementById("pen-icon");
    this.penBadgeEl = this.shadow.getElementById("pen-badge");
    this.shapeIconEl = this.shadow.getElementById("shape-icon");
    this.shapeBadgeEl = this.shadow.getElementById("shape-badge");
    this.algoIconEl = this.shadow.getElementById("algo-icon");
    this.algoBadgeEl = this.shadow.getElementById("algo-badge");
    this.orientBtn = this.shadow.getElementById("orient-btn");
    this.renderModeBtn = this.shadow.getElementById("render-mode-btn");
    this.penShellLayerEl = this.shadow.getElementById("pen-shell-layer");
    this.penNibGrabEl = this.shadow.getElementById("pen-nib-grab");

    this.panels = {
      layout: { el: this.shadow.getElementById("layout-panel"), trigger: this.shadow.getElementById("mode-trigger") },
      pen: { el: this.shadow.getElementById("pen-panel"), trigger: this.shadow.getElementById("pen-combo") },
      shape: { el: this.shadow.getElementById("shape-panel"), trigger: this.shadow.getElementById("shape-combo") },
      algo: { el: this.shadow.getElementById("algo-panel"), trigger: this.shadow.getElementById("algo-combo") },
      color: { el: this.shadow.getElementById("color-panel"), trigger: this.shadow.getElementById("color-trigger") },
      page: { el: this.shadow.getElementById("page-panel"), trigger: this.shadow.getElementById("page-trigger") },
      more: { el: this.shadow.getElementById("more-panel"), trigger: this.shadow.getElementById("more-trigger") }
    };

    this.shadow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "toggleCollapse") {
        this.toggleCollapse();
        return;
      }
      if (act === "toggleOrientation") {
        this.toggleOrientation();
        this.closeAllPanels();
        return;
      }
      if (act === "toggleRenderMode") {
        this.toggleRenderMode();
        return;
      }
      if (act.startsWith("togglePanel:")) {
        this.togglePanel(act.slice(12));
        return;
      }
      if (act === "combo:pen") {
        if (PEN_TOOL_SET.has(this.currentTool)) {
          this.togglePanel("pen");
        } else {
          this.closeAllPanels();
          this.onAction(`tool:${this.lastPenTool}`);
        }
        return;
      }
      if (act === "combo:shape") {
        if (SHAPE_TOOL_SET.has(this.currentTool)) {
          this.togglePanel("shape");
        } else {
          this.closeAllPanels();
          this.onAction(`tool:${this.lastShapeTool}`);
        }
        return;
      }
      if (act === "combo:algo") {
        if (ALGO_TOOL_SET.has(this.currentTool)) {
          this.togglePanel("algo");
        } else {
          this.closeAllPanels();
          this.onAction(`tool:${this.lastAlgoTool}`);
        }
        return;
      }
      if (btn.dataset.autoclose) {
        this.closeAllPanels();
      }
      this.onAction(act);
    });

    // Right-click on combo buttons directly opens their submenu
    this.shadow.addEventListener("contextmenu", (e) => {
      const btn = e.target.closest("[data-rclick]");
      if (!btn) return;
      e.preventDefault();
      this.togglePanel(btn.dataset.rclick);
    });

    this.onDocPointerDown = (e) => {
      const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
      if (shouldDismissPanelsForPath(path, this.panels, this.openPanelName)) {
        this.closeAllPanels();
      }
    };
    window.addEventListener("pointerdown", this.onDocPointerDown, true);

    this.onWinBlur = () => this.closeAllPanels();
    window.addEventListener("blur", this.onWinBlur);

    this.onDocKeyDown = (e) => {
      if (e.key === "Escape" && this.openPanelName) {
        this.closeAllPanels();
      }
    };
    window.addEventListener("keydown", this.onDocKeyDown, true);

    this.onWinResize = () => {
      this.clampHostIntoViewport();
      if (this.openPanelName) this.positionPanel(this.openPanelName);
    };
    window.addEventListener("resize", this.onWinResize);

    this.bindPanelHoverGestures();
    this.bindLogoAndOrbGestures();
    document.body.appendChild(this.hostEl);
    this.applyRenderMode(false);
    this.applyOrientationPosition(false);
    if (typeof ResizeObserver !== "undefined") {
      this.barResizeObs = new ResizeObserver(() => this.updatePenShellSvg());
      this.barResizeObs.observe(this.barEl);
    }
  }

  applyOrientationPosition(persist = true) {
    const isVertical = this.orientation === "vertical";
    this.wrapEl.classList.toggle("vertical", isVertical);
    this.wrapEl.classList.toggle("dock-left", isVertical && this.verticalSide === "left");
    if (this.orientBtn) {
      this.orientBtn.textContent = isVertical ? "切换为横向" : "切换为纵向";
    }
    this.hostEl.style.left = "";
    this.hostEl.style.right = "";
    this.hostEl.style.top = "";
    this.hostEl.style.bottom = "";
    this.hostEl.style.transform = "";
    if (isVertical) {
      this.hostEl.style.top = "50%";
      this.hostEl.style.transform = "translateY(-50%)";
      if (this.verticalSide === "left") {
        this.hostEl.style.left = "14px";
      } else {
        this.hostEl.style.right = "14px";
      }
    } else {
      this.hostEl.style.bottom = "14px";
      this.hostEl.style.left = "50%";
      this.hostEl.style.transform = "translateX(-50%)";
    }
    if (persist) saveOrientation(this.orientation);
    requestAnimationFrame(() => this.updatePenShellSvg());
  }

  applyRenderMode(persist = true) {
    const isPen = this.renderMode === "pen";
    this.barEl.classList.toggle("mode-pen", isPen);
    if (this.renderModeBtn) {
      this.renderModeBtn.textContent = isPen ? "外观 · 笔型" : "外观 · 胶囊";
    }
    if (!isPen && this.penShellLayerEl) {
      this.penShellLayerEl.innerHTML = "";
    }
    if (persist) saveRenderMode(this.renderMode);
    requestAnimationFrame(() => this.updatePenShellSvg());
  }

  toggleRenderMode() {
    this.renderMode = this.renderMode === "pen" ? "standard" : "pen";
    this.applyRenderMode(true);
    this.showToast(this.renderMode === "pen" ? "已切换为「灵动笔型」外观" : "已切换为「常规胶囊」外观");
  }

  updatePenShellSvg() {
    if (this.renderMode !== "pen" || !this.penShellLayerEl || this.collapsed) return;
    const w = this.barEl.clientWidth || this.barEl.getBoundingClientRect().width;
    const h = this.barEl.clientHeight || this.barEl.getBoundingClientRect().height;
    if (!w || !h) return;
    const nibColor = this.isPassthroughWarn ? "#F59E0B" : this.activeInkColor;
    const strokeColor = this.isPassthroughWarn ? "#F59E0B" : "rgba(255, 255, 255, 0.16)";
    const strokeWidth = this.isPassthroughWarn ? 1.6 : 1.1;
    this.penShellLayerEl.innerHTML = buildPenShellSvg(w, h, this.orientation, {
      nibColor,
      strokeColor,
      strokeWidth
    });
  }

  toggleOrientation() {
    this.orientation = this.orientation === "vertical" ? "horizontal" : "vertical";
    this.verticalSide = "right";
    this.closeAllPanels();
    this.applyOrientationPosition(true);
    this.showToast(this.orientation === "vertical" ? "工具栏已切换为纵向靠右" : "工具栏已切换为底部横向");
  }

  clampHostIntoViewport() {
    if (!this.hostEl.isConnected) return;
    if (this.hostEl.style.transform && this.hostEl.style.transform !== "none") return;
    const rect = this.hostEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const margin = 12;
    const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
    const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
    const left = Math.max(margin, Math.min(maxLeft, rect.left));
    const top = Math.max(margin, Math.min(maxTop, rect.top));
    this.hostEl.style.left = `${Math.round(left)}px`;
    this.hostEl.style.top = `${Math.round(top)}px`;
  }

  bindPanelHoverGestures() {
    const HOVER_OPEN_DELAY_MS = 90;
    for (const [name, panel] of Object.entries(this.panels)) {
      panel.trigger.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "touch" || this.collapsed || this.dragState?.moved) return;
        clearTimeout(this.hoverCloseTimer);
        clearTimeout(this.hoverOpenTimer);
        if (this.openPanelName === name) return;
        if (this.openPanelName) {
          this.openPanel(name, "hover");
        } else {
          this.hoverOpenTimer = setTimeout(() => {
            if (!this.collapsed && !this.dragState?.moved) {
              this.openPanel(name, "hover");
            }
          }, HOVER_OPEN_DELAY_MS);
        }
      });

      panel.trigger.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "touch") return;
        clearTimeout(this.hoverOpenTimer);
        if (this.openPanelName === name && this.panelOpenedBy === "hover") {
          this.scheduleHoverClose();
        }
      });

      panel.el.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "touch") return;
        clearTimeout(this.hoverCloseTimer);
      });

      panel.el.addEventListener("pointerleave", (e) => {
        if (e.pointerType === "touch") return;
        if (this.openPanelName === name && this.panelOpenedBy === "hover") {
          this.scheduleHoverClose();
        }
      });
    }
  }

  scheduleHoverClose(delayMs = 220) {
    clearTimeout(this.hoverCloseTimer);
    this.hoverCloseTimer = setTimeout(() => {
      if (this.panelOpenedBy === "hover") {
        this.closeAllPanels();
      }
    }, delayMs);
  }

  openPanel(name, source = "click") {
    const target = this.panels[name];
    if (!target) return;
    clearTimeout(this.hoverOpenTimer);
    clearTimeout(this.hoverCloseTimer);
    for (const p of Object.values(this.panels)) {
      p.el.classList.remove("open");
    }
    target.el.classList.add("open");
    this.openPanelName = name;
    this.panelOpenedBy = source;
    this.panelOpenedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.positionPanel(name);
    this.syncPanelTriggers();
  }

  positionPanel(name) {
    const target = this.panels[name];
    if (!target || !target.el.classList.contains("open")) return;
    const barRect = this.wrapEl.getBoundingClientRect();
    const triggerRect = target.trigger.getBoundingClientRect();
    const panelRect = target.el.getBoundingClientRect();
    if (!barRect.width || !barRect.height || !triggerRect.width) return;
    const pos = computePopoverPosition(
      barRect,
      triggerRect,
      { width: panelRect.width || target.el.offsetWidth, height: panelRect.height || target.el.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      this.orientation
    );
    target.el.style.left = pos.left !== null ? `${pos.left}px` : "auto";
    target.el.style.right = pos.right !== null ? `${pos.right}px` : "auto";
    target.el.style.top = pos.top !== null ? `${pos.top}px` : "auto";
    target.el.style.bottom = pos.bottom !== null ? `${pos.bottom}px` : "auto";
  }

  togglePanel(name) {
    const target = this.panels[name];
    if (!target) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const action = resolvePanelClickAction(
      {
        openPanelName: this.openPanelName,
        panelOpenedBy: this.panelOpenedBy,
        panelOpenedAt: this.panelOpenedAt
      },
      name,
      now
    );
    if (action === "open") {
      this.openPanel(name, "click");
    } else if (action === "promote") {
      this.panelOpenedBy = "click";
      clearTimeout(this.hoverCloseTimer);
    } else {
      this.closeAllPanels();
    }
  }

  closeAllPanels() {
    clearTimeout(this.hoverOpenTimer);
    clearTimeout(this.hoverCloseTimer);
    for (const p of Object.values(this.panels)) {
      p.el.classList.remove("open");
    }
    this.openPanelName = null;
    this.panelOpenedBy = null;
    this.panelOpenedAt = 0;
    this.syncPanelTriggers();
  }

  syncPanelTriggers() {
    for (const p of Object.values(this.panels)) {
      p.trigger.classList.toggle("panel-open", p.el.classList.contains("open"));
    }
  }

  bindLogoAndOrbGestures() {
    const attachDrag = (el, isOrb) => {
      el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const rect = this.hostEl.getBoundingClientRect();
        this.hostEl.style.transform = "none";
        this.hostEl.style.bottom = "auto";
        this.hostEl.style.right = "auto";
        this.hostEl.style.left = `${rect.left}px`;
        this.hostEl.style.top = `${rect.top}px`;
        try { el.setPointerCapture(e.pointerId); } catch {}
        this.dragState = {
          el,
          isOrb,
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: rect.left,
          origTop: rect.top,
          moved: false
        };
      });

      el.addEventListener("pointermove", (e) => {
        if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
        const dx = e.clientX - this.dragState.startX;
        const dy = e.clientY - this.dragState.startY;
        if (!this.dragState.moved && Math.hypot(dx, dy) > 4) {
          this.dragState.moved = true;
          this.closeAllPanels();
        }
        if (this.dragState.moved) {
          this.hostEl.style.left = `${this.dragState.origLeft + dx}px`;
          this.hostEl.style.top = `${this.dragState.origTop + dy}px`;
        }
      });

      const endDrag = (e) => {
        if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
        const st = this.dragState;
        this.dragState = null;

        if (st.moved) {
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
          if (this.orientation === "vertical") {
            this.verticalSide = snapped.edge === "left" ? "left" : "right";
            this.wrapEl.classList.toggle("dock-left", this.verticalSide === "left");
          }
          return;
        }

        // Click (movement <= 4px)
        const now = performance.now();
        if (st.isOrb) {
          if (now - this.lastToggleTs > 200) {
            this.lastToggleTs = now;
            this.toggleCollapse();
          }
          return;
        }

        // Expanded logo: double-click (<=450ms & <=16px stylus tolerance) switches orientation;
        // single-click collapses into the 42x42 floating orb.
        const dt = now - this.lastLogoClick.t;
        const dist = Math.hypot(e.clientX - this.lastLogoClick.x, e.clientY - this.lastLogoClick.y);
        if (dt <= 450 && dist <= 16) {
          clearTimeout(this.singleClickTimer);
          this.lastLogoClick = { t: 0, x: 0, y: 0 };
          this.toggleOrientation();
          return;
        }
        this.lastLogoClick = { t: now, x: e.clientX, y: e.clientY };
        clearTimeout(this.singleClickTimer);
        this.singleClickTimer = setTimeout(() => {
          const tNow = performance.now();
          if (tNow - this.lastToggleTs > 200) {
            this.lastToggleTs = tNow;
            this.toggleCollapse();
          }
        }, 230);
      };

      el.addEventListener("pointerup", endDrag);
      el.addEventListener("pointercancel", endDrag);
    };

    attachDrag(this.dragHandleEl, false);
    attachDrag(this.penNibGrabEl, false);
    attachDrag(this.expandBtn, true);
  }

  toggleCollapse() {
    this.collapsed = !this.collapsed;
    this.barEl.style.display = this.collapsed ? "none" : "flex";
    if (this.collapsed) this.closeAllPanels();
    this.expandBtn.style.display = this.collapsed ? "inline-flex" : "none";
    requestAnimationFrame(() => {
      this.clampHostIntoViewport();
      this.updatePenShellSvg();
    });
  }

  showToast(message, durationMs = 2400) {
    const rect = this.hostEl.getBoundingClientRect();
    const flipBelow = this.orientation !== "vertical" && rect.top < 64;
    this.toastEl.classList.toggle("below", flipBelow);
    this.toastEl.textContent = message;
    this.toastEl.style.display = "block";
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.style.display = "none";
    }, durationMs);
  }

  renderWidthDots(containerEl, presets, activeWidth, includeStepBtns = false) {
    if (!containerEl) return;
    const dotBtns = presets
      .map((w) => {
        const dotPx = Math.max(4, Math.min(13, Math.round(w * 0.85 + 2.5)));
        const active = Math.abs(activeWidth - w) < 0.35;
        return `<button class="w-btn ${active ? "active" : ""}" data-act="width:${w}" title="线宽 ${w}px"><span class="w-dot" style="width:${dotPx}px;height:${dotPx}px;"></span></button>`;
      })
      .join("");
    if (includeStepBtns) {
      containerEl.innerHTML =
        `<button class="w-btn" data-act="widthDelta:-0.8" title="减小线宽 ([)">−</button>` +
        dotBtns +
        `<button class="w-btn" data-act="widthDelta:0.8" title="增大线宽 (])">+</button>`;
    } else {
      containerEl.innerHTML = dotBtns;
    }
  }

  renderState(state) {
    const setActive = (act, on) => {
      const el = this.shadow.querySelector(`[data-act="${act}"]`);
      if (el) el.classList.toggle("active", Boolean(on));
    };

    this.currentTool = state.tool;
    if (PEN_TOOL_SET.has(state.tool)) this.lastPenTool = state.tool;
    if (SHAPE_TOOL_SET.has(state.tool)) this.lastShapeTool = state.tool;
    if (ALGO_TOOL_SET.has(state.tool)) this.lastAlgoTool = state.tool;

    const category = SHAPE_TOOL_SET.has(state.tool)
      ? "shape"
      : ALGO_TOOL_SET.has(state.tool)
        ? "algo"
        : "pen";
    this.currentCategory = category;
    const activeWidth =
      category === "shape"
        ? (state.shapeWidth ?? 2.6)
        : category === "algo"
          ? (state.algoWidth ?? 2.0)
          : (state.penWidth ?? 4);
    this.currentWidth = activeWidth;

    // Mode button dynamic icon & badge
    this.modeIconEl.innerHTML = ICONS[state.mode] || ICONS.split;
    this.modeBadgeEl.textContent = `${MODE_BADGES[state.mode] || "分"}${state.whiteboardLocked ? "🔒" : ""}`;

    // Passthrough amber warning (webAnnotationEnabled === false in split/web mode)
    const isPassthroughWarn = state.webAnnotationEnabled === false && state.mode !== "whiteboard";
    this.barEl.classList.toggle("passthrough-amber", isPassthroughWarn);
    this.webAnnotBtn.classList.toggle("amber-active", isPassthroughWarn);
    this.webAnnotBtn.classList.toggle("active", !isPassthroughWarn && state.mode !== "whiteboard");

    // Combo buttons dynamic icon & badge
    this.penIconEl.innerHTML = ICONS[this.lastPenTool] || ICONS.pen;
    this.penBadgeEl.textContent = TOOL_BADGES[this.lastPenTool] || "P";
    this.panels.pen.trigger.classList.toggle("active", PEN_TOOL_SET.has(state.tool));

    this.shapeIconEl.innerHTML = ICONS[this.lastShapeTool] || ICONS.rect;
    this.shapeBadgeEl.textContent = TOOL_BADGES[this.lastShapeTool] || "R";
    this.panels.shape.trigger.classList.toggle("active", SHAPE_TOOL_SET.has(state.tool));

    this.algoIconEl.innerHTML = ICONS[this.lastAlgoTool] || ICONS.array;
    this.algoBadgeEl.textContent = TOOL_BADGES[this.lastAlgoTool] || "S";
    this.panels.algo.trigger.classList.toggle("active", ALGO_TOOL_SET.has(state.tool));

    setActive("mode:web", state.mode === "web");
    setActive("mode:split", state.mode === "split");
    setActive("mode:whiteboard", state.mode === "whiteboard");
    setActive("swap", state.swapped);
    setActive("lockBoard", state.whiteboardLocked);
    setActive("toggleHud", state.hudVisible);
    this.panels.more.trigger.classList.toggle("active", Boolean(state.hudVisible || state.timerVisible));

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

    // Active color + live orb & width capsule preview
    const activeColor = state.tool === "highlighter" ? state.hlColor : state.penColor;
    const orbSize = Math.round(Math.max(10, Math.min(17, activeWidth * 0.7 + 9.5)));
    const barH = Math.max(1.4, Math.min(4.2, activeWidth * 0.32 + 1.0)).toFixed(1);
    this.colorOrbEl.style.width = `${orbSize}px`;
    this.colorOrbEl.style.height = `${orbSize}px`;
    this.colorOrbEl.style.background = activeColor;
    this.widthBarEl.style.height = `${barH}px`;

    // Sync pen nib & orb ring with active ink color (or Amber in passthrough mode)
    this.activeInkColor = activeColor;
    this.isPassthroughWarn = isPassthroughWarn;
    this.updatePenShellSvg();
    const ringHex = isPassthroughWarn ? "#F59E0B" : activeColor;
    this.expandBtn.style.setProperty("--orb-ring", ringHex);
    this.expandBtn.style.setProperty("--orb-glow", isPassthroughWarn ? "rgba(245, 158, 11, 0.28)" : "rgba(56, 189, 248, 0.25)");
    this.expandBtn.style.setProperty("--orb-glow-hover", isPassthroughWarn ? "rgba(245, 158, 11, 0.44)" : "rgba(56, 189, 248, 0.42)");

    // Swatches: 5 preset colors + permanent pure black & pure white (or 3 HL colors for highlighter)
    const palette = state.tool === "highlighter" ? HL_COLORS : PEN_COLORS;
    const presetHtml = palette
      .map(
        (c) => `<button class="swatch ${c.hex.toLowerCase() === activeColor.toLowerCase() ? "active" : ""}" style="background:${c.hex}" data-act="color:${c.hex}" title="${c.label}" data-autoclose="1"></button>`
      )
      .join("");
    const bwHtml = state.tool === "highlighter"
      ? ""
      : `<span class="swatch-sep"></span>` +
        PERMANENT_BW_COLORS.map(
          (c) => `<button class="swatch ${c.hex.toLowerCase() === activeColor.toLowerCase() ? "active" : ""}" style="background:${c.hex}" data-act="color:${c.hex}" title="${c.label}" data-autoclose="1"></button>`
        ).join("");
    this.swatchesEl.innerHTML = presetHtml + bwHtml;

    // Category-specific width controls
    const catNames = { pen: "手写笔宽", shape: "几何线宽", algo: "算法教具线宽" };
    this.widthCatLabelEl.textContent = catNames[category];
    this.widthValLabelEl.textContent = `${Number(activeWidth).toFixed(1)}px`;
    this.renderWidthDots(this.penWidthRowEl, CATEGORY_WIDTH_PRESETS.pen, state.penWidth ?? 4, false);
    this.renderWidthDots(this.shapeWidthRowEl, CATEGORY_WIDTH_PRESETS.shape, state.shapeWidth ?? 2.6, false);
    this.renderWidthDots(this.algoWidthRowEl, CATEGORY_WIDTH_PRESETS.algo, state.algoWidth ?? 2.0, false);
    this.renderWidthDots(this.colorWidthRowEl, CATEGORY_WIDTH_PRESETS[category], activeWidth, true);

    const undoBtn = this.shadow.querySelector('[data-act="undo"]');
    const redoBtn = this.shadow.querySelector('[data-act="redo"]');
    if (undoBtn) undoBtn.disabled = !state.canUndo;
    if (redoBtn) redoBtn.disabled = !state.canRedo;

    const pageStr = `${state.activeBoardIndex + 1}/${state.boardPageCount}`;
    this.pageIndEl.textContent = pageStr;
    this.pageIndFullEl.textContent = `${state.activeBoardIndex + 1} / ${state.boardPageCount}`;
    this.zoomResetBtn.textContent = `${Math.round((state.zoom || 1) * 100)}%`;
    if (this.openPanelName) this.positionPanel(this.openPanelName);
  }

  destroy() {
    clearTimeout(this.toastTimer);
    clearTimeout(this.singleClickTimer);
    clearTimeout(this.hoverOpenTimer);
    clearTimeout(this.hoverCloseTimer);
    if (this.barResizeObs) this.barResizeObs.disconnect();
    window.removeEventListener("pointerdown", this.onDocPointerDown, true);
    window.removeEventListener("blur", this.onWinBlur);
    window.removeEventListener("keydown", this.onDocKeyDown, true);
    window.removeEventListener("resize", this.onWinResize);
    this.hostEl.remove();
  }
}
