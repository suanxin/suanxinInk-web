// SPDX-License-Identifier: Apache-2.0

function isScrollableElement(el, win) {
  if (!el || el.nodeType !== 1) return false;
  if (el.classList?.contains("sx-ext-web-input") || el.classList?.contains("p3-band-overlay")) {
    return false;
  }
  if (el.scrollHeight <= el.clientHeight + 24) return false;
  const ov = win.getComputedStyle(el).overflowY;
  return ov === "auto" || ov === "scroll" || ov === "overlay";
}

/**
 * Detect the real primary scrolling container on arbitrary third-party websites.
 * Supports:
 *  - Classic document-scrolling pages (window / document.scrollingElement)
 *  - Modern SPA pages & Angular/Web Component apps (e.g. <infinite-scroller>, <mat-sidenav-content>)
 *    via both viewport-center ancestor walk (elementsFromPoint) and full DOM scan.
 */
export function findPrimaryScrollContainer(doc = document, win = window) {
  const docEl = doc.scrollingElement || doc.documentElement;
  const body = doc.body;
  if (!docEl || !body) {
    return { kind: "document", scrollEl: docEl || body, mountEl: body || docEl };
  }

  // 1. Walk ancestors from viewport center first (hits custom elements like <infinite-scroller> immediately)
  const minW = Math.max(240, win.innerWidth * 0.35);
  const minH = Math.max(240, win.innerHeight * 0.35);

  if (typeof doc.elementsFromPoint === "function") {
    const centerEls = doc.elementsFromPoint(win.innerWidth * 0.5, win.innerHeight * 0.5);
    for (const el of centerEls) {
      if (el === doc.documentElement || el === body) continue;
      if (!isScrollableElement(el, win)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= minW && rect.height >= minH) {
        return { kind: "element", scrollEl: el, mountEl: el };
      }
    }
  }

  // 2. Check standard document scrolling
  const htmlOv = win.getComputedStyle(doc.documentElement).overflowY;
  const bodyOv = win.getComputedStyle(body).overflowY;
  const docLocked =
    htmlOv === "hidden" || htmlOv === "clip" || bodyOv === "hidden" || bodyOv === "clip";

  if (!docLocked && docEl.scrollHeight > win.innerHeight + 24) {
    return { kind: "document", scrollEl: docEl, mountEl: body };
  }

  // 3. Full element scan (including custom Web Components, excluding script/style/svg)
  let best = null;
  let bestScore = 0;
  const nodes = body.querySelectorAll("*");
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "SVG" || tag === "PATH" || tag === "CANVAS") {
      continue;
    }
    if (!isScrollableElement(el, win)) continue;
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
