// SPDX-License-Identifier: Apache-2.0

/**
 * Detect the real primary scrolling container on arbitrary third-party websites.
 * Supports both:
 *  - Classic document-scrolling pages (window / document.scrollingElement)
 *  - Modern SPA pages with `html, body { height: 100%; overflow: hidden }` and an inner `overflow-y: auto` container.
 */
export function findPrimaryScrollContainer(doc = document, win = window) {
  const docEl = doc.scrollingElement || doc.documentElement;
  const body = doc.body;
  if (!docEl || !body) {
    return { kind: "document", scrollEl: docEl || body, mountEl: body || docEl };
  }

  const htmlOv = win.getComputedStyle(doc.documentElement).overflowY;
  const bodyOv = win.getComputedStyle(body).overflowY;
  const docLocked =
    htmlOv === "hidden" || htmlOv === "clip" || bodyOv === "hidden" || bodyOv === "clip";

  if (!docLocked && docEl.scrollHeight > win.innerHeight + 24) {
    return { kind: "document", scrollEl: docEl, mountEl: body };
  }

  // Scan for the largest visible inner scrollable container
  const minW = Math.max(240, win.innerWidth * 0.35);
  const minH = Math.max(240, win.innerHeight * 0.35);
  let best = null;
  let bestScore = 0;

  const nodes = body.querySelectorAll("div, main, section, article, [data-scroll]");
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (el.classList.contains("sx-ext-web-input") || el.classList.contains("p3-band-overlay")) {
      continue;
    }
    if (el.scrollHeight <= el.clientHeight + 24) continue;
    const style = win.getComputedStyle(el);
    const ov = style.overflowY;
    if (ov !== "auto" && ov !== "scroll" && ov !== "overlay") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < minW || rect.height < minH) continue;
    const score = rect.width * rect.height;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (best) {
    return { kind: "element", scrollEl: best, mountEl: best };
  }
  return { kind: "document", scrollEl: docEl, mountEl: body };
}
