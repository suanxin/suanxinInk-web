// SPDX-License-Identifier: Apache-2.0

function rawUpdatesSupported() {
  if (typeof window === "undefined") return false;
  return ("onpointerrawupdate" in window) ||
    (typeof HTMLElement !== "undefined" && "onpointerrawupdate" in HTMLElement.prototype);
}

export class PointerInkInput {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.supportsRaw = rawUpdatesSupported();
    this.active = null;
    this.handleDown = this.handleDown.bind(this);
    this.handleMove = this.handleMove.bind(this);
    this.handleRaw = this.handleRaw.bind(this);
    this.handleUp = this.handleUp.bind(this);
    this.handleCancel = this.handleCancel.bind(this);
    this.handleLostCapture = this.handleLostCapture.bind(this);
  }

  attach() {
    this.canvas.addEventListener("pointerdown", this.handleDown);
    this.canvas.addEventListener("pointermove", this.handleMove);
    if (this.supportsRaw) this.canvas.addEventListener("pointerrawupdate", this.handleRaw);
    this.canvas.addEventListener("pointerup", this.handleUp);
    this.canvas.addEventListener("pointercancel", this.handleCancel);
    this.canvas.addEventListener("lostpointercapture", this.handleLostCapture);
  }

  detach() {
    this.canvas.removeEventListener("pointerdown", this.handleDown);
    this.canvas.removeEventListener("pointermove", this.handleMove);
    this.canvas.removeEventListener("pointerrawupdate", this.handleRaw);
    this.canvas.removeEventListener("pointerup", this.handleUp);
    this.canvas.removeEventListener("pointercancel", this.handleCancel);
    this.canvas.removeEventListener("lostpointercapture", this.handleLostCapture);
  }

  samplesFromEvent(event) {
    const rect = this.canvas.getBoundingClientRect();
    let coalesced = [];
    if (typeof event.getCoalescedEvents === "function") {
      try {
        coalesced = event.getCoalescedEvents() || [];
      } catch {
        coalesced = [];
      }
    }
    const list = coalesced.length > 0 ? coalesced : [event];
    return list.map((pointerEvent) => ({
      x: pointerEvent.clientX - rect.left,
      y: pointerEvent.clientY - rect.top,
      pressure: pointerEvent.pressure,
      timestamp: pointerEvent.timeStamp
    }));
  }

  handleDown(event) {
    if (this.active || event.isPrimary === false) return;
    if (event.pointerType === "touch") return;
    if (event.pointerType !== "pen" && event.pointerType !== "mouse") return;
    if (event.button !== 0) return;
    const handlerStart = performance.now();
    this.active = { pointerId: event.pointerId };
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is an optimization, not a correctness requirement.
    }
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    this.callbacks.onBegin({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      pressure: event.pressure,
      timestamp: event.timeStamp
    }, {
      pointerType: event.pointerType,
      pointerId: event.pointerId,
      handlerStart,
      eventTimestamp: event.timeStamp
    });
  }

  handleRaw(event) {
    if (!this.active || event.pointerId !== this.active.pointerId) return;
    this.emitSamples(event, "rawupdate");
  }

  handleMove(event) {
    if (!this.active || event.pointerId !== this.active.pointerId) return;
    if (this.supportsRaw) return;
    this.emitSamples(event, "pointermove");
  }

  emitSamples(event, source) {
    const handlerStart = performance.now();
    const samples = this.samplesFromEvent(event);
    if (samples.length === 0) return;
    this.callbacks.onSamples(samples, {
      handlerStart,
      eventTimestamp: event.timeStamp,
      source
    });
  }

  handleUp(event) {
    if (!this.active || event.pointerId !== this.active.pointerId) return;
    const handlerStart = performance.now();
    const rect = this.canvas.getBoundingClientRect();
    const pointerId = this.active.pointerId;
    this.active = null;
    try {
      if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId);
    } catch {
      // The browser may release capture itself.
    }
    this.callbacks.onEnd({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      pressure: event.pressure,
      timestamp: event.timeStamp
    }, { handlerStart, eventTimestamp: event.timeStamp });
  }

  handleCancel(event) {
    if (!this.active || event.pointerId !== this.active.pointerId) return;
    const pointerId = this.active.pointerId;
    this.active = null;
    try {
      if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId);
    } catch {
      // Ignore capture cleanup failure.
    }
    this.callbacks.onCancel({ handlerStart: performance.now(), eventTimestamp: event.timeStamp });
  }

  handleLostCapture(event) {
    if (!this.active || event.pointerId !== this.active.pointerId) return;
    this.active = null;
    this.callbacks.onCancel({ handlerStart: performance.now(), eventTimestamp: event.timeStamp });
  }
}
