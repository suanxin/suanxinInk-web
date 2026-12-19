// SPDX-License-Identifier: Apache-2.0

/**
 * Hardened pointer input session for Windows Ink + GAOMON M6 + Chrome.
 * Addresses 3 real-hardware quirks verified in P3 diagnostics:
 * 1. Strict activePointerId locking: drops interleaved ghost mouse (pointerId: 1) events during an active pen stroke.
 * 2. Pen pressure carry-forward: when pointerType === "pen" reports pressure === 0 mid-stroke,
 *    reuses lastValidPressure instead of falling back to 0.5 (prevents stroke width spikes).
 * 3. Commit-on-pointercancel: commits strokes with >= 2 points on pointercancel instead of discarding them.
 */
export class PointerStrokeGuard {
  constructor(options = {}) {
    this.defaultPressure = options.defaultPressure ?? 0.5;
    this.activePointerId = null;
    this.activePointerType = null;
    this.lastValidPressure = this.defaultPressure;
  }

  isActive() {
    return this.activePointerId !== null;
  }

  begin(event) {
    if (this.activePointerId !== null) return null;
    if (typeof event.button === "number" && event.button !== 0) return null;

    this.activePointerId = event.pointerId ?? 0;
    this.activePointerType = event.pointerType || "mouse";
    const p = this.resolvePressure(event.pressure, this.activePointerType, true);
    this.lastValidPressure = p;
    return {
      pointerId: this.activePointerId,
      pointerType: this.activePointerType,
      pressure: p
    };
  }

  acceptMove(event) {
    if (this.activePointerId === null) return null;
    const pid = event.pointerId ?? 0;
    if (pid !== this.activePointerId) {
      // Drop interleaved ghost mouse/pen events from a different pointerId
      return null;
    }
    const p = this.resolvePressure(event.pressure, this.activePointerType, false);
    this.lastValidPressure = p;
    return {
      pointerId: pid,
      pointerType: this.activePointerType,
      pressure: p
    };
  }

  end(event, isCancel = false) {
    if (this.activePointerId === null) return { matched: false, shouldCommit: false };
    const pid = event?.pointerId ?? this.activePointerId;
    if (pid !== this.activePointerId) return { matched: false, shouldCommit: false };

    this.activePointerId = null;
    this.activePointerType = null;
    this.lastValidPressure = this.defaultPressure;
    return {
      matched: true,
      isCancel,
      // Even on pointercancel, caller should commit if >= 2 points were captured
      shouldCommit: true
    };
  }

  resolvePressure(rawPressure, pointerType, isStart) {
    const valid = typeof rawPressure === "number" && Number.isFinite(rawPressure);
    if (pointerType === "pen") {
      if (valid && rawPressure > 0) {
        return Math.min(1, Math.max(0.01, rawPressure));
      }
      // Mid-stroke zero-pressure glitch: carry forward previous valid pressure
      return isStart ? 0.15 : this.lastValidPressure;
    }
    return valid && rawPressure > 0 ? Math.min(1, rawPressure) : this.defaultPressure;
  }

  reset() {
    this.activePointerId = null;
    this.activePointerType = null;
    this.lastValidPressure = this.defaultPressure;
  }
}
