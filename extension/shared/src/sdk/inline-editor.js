// SPDX-License-Identifier: Apache-2.0

/**
 * In-Place DOM Text & Cell Editor (G11, Section 7.2 & 7.3, R07, R08).
 * Supports CJK IME composition without premature commit/shortcut triggers,
 * multi-line text, bound shape/line labels, graph node / step badge editing,
 * and Array / Matrix cell keyboard navigation.
 */

import { TEXT_PRESETS } from "./shapes.js";

/**
 * Compute next cell coordinate for Array or Matrix keyboard navigation (Section 7.3).
 */
export function nextCellCoord(shape, row, col, key, shiftKey = false) {
  if (!shape) return null;
  if (shape.type === "array") {
    const n = Math.max(1, shape.values?.length || 1);
    if (key === "Tab") {
      return { row: 0, col: shiftKey ? (col - 1 + n) % n : (col + 1) % n };
    }
    if (key === "Enter") {
      const next = shiftKey ? col - 1 : col + 1;
      return next >= 0 && next < n ? { row: 0, col: next } : null;
    }
    if (key === "ArrowUp" || key === "ArrowLeft") {
      return col > 0 ? { row: 0, col: col - 1 } : null;
    }
    if (key === "ArrowDown" || key === "ArrowRight") {
      return col < n - 1 ? { row: 0, col: col + 1 } : null;
    }
    return null;
  }

  if (shape.type === "matrix") {
    const rows = Math.max(1, shape.rows || 4);
    const cols = Math.max(1, shape.cols || 5);
    if (key === "Tab") {
      const total = rows * cols;
      const flat = row * cols + col;
      const nextFlat = shiftKey ? (flat - 1 + total) % total : (flat + 1) % total;
      return { row: Math.floor(nextFlat / cols), col: nextFlat % cols };
    }
    if (key === "Enter") {
      const nextR = shiftKey ? row - 1 : row + 1;
      return nextR >= 0 && nextR < rows ? { row: nextR, col } : null;
    }
    if (key === "ArrowUp") return row > 0 ? { row: row - 1, col } : null;
    if (key === "ArrowDown") return row < rows - 1 ? { row: row + 1, col } : null;
    if (key === "ArrowLeft") return col > 0 ? { row, col: col - 1 } : null;
    if (key === "ArrowRight") return col < cols - 1 ? { row, col: col + 1 } : null;
  }
  return null;
}

export class InlineTextEditor {
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.active = null; // { mode, shapeId, row, col, onCommit, onNavigate, onCancel, ... }
    this.isComposing = false;
    this.el = null;
  }

  isOpen() {
    return Boolean(this.active && this.el);
  }

  isFocused() {
    return Boolean(this.isOpen() && typeof document !== "undefined" && document.activeElement === this.el);
  }

  getActiveTarget() {
    if (!this.active) return null;
    return {
      mode: this.active.mode,
      shapeId: this.active.shapeId,
      row: this.active.row,
      col: this.active.col
    };
  }

  open(config) {
    this.commitAndClose();
    this.active = config;
    this.isComposing = false;

    const multiline = Boolean(config.multiline);
    const el = document.createElement(multiline ? "textarea" : "input");
    if (!multiline) el.type = "text";
    el.className = "sx-inline-editor";
    el.value = String(config.initialValue ?? "");
    el.spellcheck = false;

    const fs = Math.max(11, Math.round((config.fontSize || 20) * (config.zoom || 1)));
    const ff = config.fontFamily || TEXT_PRESETS[0].fontFamily;
    const align = config.textAlign || "left";
    const bg = config.background || "rgba(255,255,255,0.95)";
    const color = config.color || "#0f172a";

    el.style.cssText =
      `position:absolute;z-index:25;box-sizing:border-box;outline:2px solid #2563eb;` +
      `border:none;border-radius:4px;padding:${multiline ? "4px 6px" : "0 4px"};` +
      `margin:0;resize:none;overflow:hidden;line-height:1.35;` +
      `font-weight:${config.fontWeight || 600};font-size:${fs}px;font-family:${ff};` +
      `color:${color};background:${bg};text-align:${align};` +
      `left:${Math.round(config.screenX)}px;top:${Math.round(config.screenY)}px;` +
      `min-width:${Math.max(44, Math.round(config.screenWidth || 80))}px;` +
      `min-height:${Math.max(26, Math.round(config.screenHeight || 30))}px;` +
      `width:${Math.max(44, Math.round(config.screenWidth || 80))}px;` +
      `height:${Math.max(26, Math.round(config.screenHeight || 30))}px;`;

    el.addEventListener("compositionstart", () => {
      this.isComposing = true;
    });
    el.addEventListener("compositionend", () => {
      this.isComposing = false;
    });

    el.addEventListener("input", () => {
      if (multiline) {
        el.style.height = "auto";
        el.style.height = `${Math.max(config.screenHeight || 30, el.scrollHeight + 4)}px`;
        const longest = Math.max(4, ...el.value.split("\n").map((l) => l.length));
        el.style.width = `${Math.max(config.screenWidth || 90, longest * fs * 0.78 + 20)}px`;
      }
    });

    el.addEventListener("keydown", (e) => {
      // Stop ALL keystrokes from leaking to whiteboard shortcuts while typing!
      e.stopPropagation();

      // During CJK IME composition, let IME handle Enter/Space/Arrows (R08)
      if (this.isComposing || e.isComposing || e.keyCode === 229) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        this.commitAndClose();
        return;
      }

      if (config.mode === "cell") {
        if (e.key === "Tab" || e.key === "Enter" || e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const val = el.value;
          const navKey = e.key;
          const shift = e.shiftKey;
          const navCb = config.onNavigate;
          this.commitAndClose(val);
          if (navCb) navCb(navKey, shift);
          return;
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const allSelected = el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0;
          const atLeft = el.selectionStart === 0 && el.selectionEnd === 0;
          const atRight = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
          if (allSelected || (e.key === "ArrowLeft" && atLeft) || (e.key === "ArrowRight" && atRight)) {
            e.preventDefault();
            const val = el.value;
            const navKey = e.key;
            const navCb = config.onNavigate;
            this.commitAndClose(val);
            if (navCb) navCb(navKey, false);
            return;
          }
        }
        return;
      }

      // Single-line node / badge editors commit on Enter
      if (!multiline && e.key === "Enter") {
        e.preventDefault();
        this.commitAndClose();
        return;
      }

      // Multi-line text / shape-bound editors commit on Ctrl+Enter
      if (multiline && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.commitAndClose();
      }
    });

    // Prevent pointerdown inside editor from starting whiteboard drawing
    el.addEventListener("pointerdown", (e) => e.stopPropagation());

    this.el = el;
    this.containerEl.appendChild(el);
    el.focus();
    if (config.selectAll !== false && el.value.length > 0) {
      el.select();
    }
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (this.el === el && document.activeElement !== el) {
          el.focus();
          if (config.selectAll !== false && el.value.length > 0) el.select();
        }
      });
    }
  }

  commitAndClose(overrideValue = null) {
    if (!this.active || !this.el) return false;
    const cfg = this.active;
    const val = overrideValue !== null ? overrideValue : this.el.value;
    this.active = null;
    this.el.remove();
    this.el = null;
    this.isComposing = false;
    if (typeof cfg.onCommit === "function") {
      cfg.onCommit(val);
    }
    return true;
  }

  cancel() {
    if (!this.active || !this.el) return;
    const cfg = this.active;
    this.active = null;
    this.el.remove();
    this.el = null;
    this.isComposing = false;
    if (typeof cfg.onCancel === "function") cfg.onCancel();
  }

  destroy() {
    this.commitAndClose();
  }
}
