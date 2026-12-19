// SPDX-License-Identifier: Apache-2.0

/**
 * Normalize a page URL into a deterministic storage key.
 * - Keeps origin + pathname (without redundant trailing slash) + search.
 * - Ignores ordinary in-page anchors (e.g. #hint, #section-2).
 * - Optionally preserves hash-router paths starting with "#/" (e.g. #/problem/1001).
 */
export function normalizeUrlKey(rawUrl, options = {}) {
  const { preserveHashRoute = true } = options;
  let parsed;
  try {
    parsed = new URL(rawUrl, "http://localhost");
  } catch {
    return String(rawUrl || "").trim();
  }

  let pathname = parsed.pathname || "/";
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }

  const search = parsed.search && parsed.search !== "?" ? parsed.search : "";
  let hashPart = "";
  if (preserveHashRoute && parsed.hash && parsed.hash.startsWith("#/")) {
    hashPart = parsed.hash;
  }

  return `${parsed.origin}${pathname}${search}${hashPart}`;
}

/**
 * Watch browser URL changes in SPA environments without coupling to host business IDs.
 * Intercepts history.pushState / history.replaceState and listens to popstate / hashchange.
 */
export function createSpaUrlWatcher(onChange, options = {}) {
  const win = options.windowObj || window;
  const hist = win.history;
  let lastUrl = win.location.href;
  let lastKey = normalizeUrlKey(lastUrl, options);
  let disposed = false;

  const notify = (trigger) => {
    if (disposed) return;
    const nextUrl = win.location.href;
    const nextKey = normalizeUrlKey(nextUrl, options);
    const keyChanged = nextKey !== lastKey;
    const prevUrl = lastUrl;
    const prevKey = lastKey;
    lastUrl = nextUrl;
    lastKey = nextKey;
    onChange({
      trigger,
      url: nextUrl,
      prevUrl,
      urlKey: nextKey,
      prevUrlKey: prevKey,
      keyChanged
    });
  };

  const origPushState = hist.pushState.bind(hist);
  const origReplaceState = hist.replaceState.bind(hist);

  hist.pushState = function patchedPushState(...args) {
    const result = origPushState(...args);
    notify("pushState");
    return result;
  };

  hist.replaceState = function patchedReplaceState(...args) {
    const result = origReplaceState(...args);
    notify("replaceState");
    return result;
  };

  const onPopState = () => notify("popstate");
  const onHashChange = () => notify("hashchange");

  win.addEventListener("popstate", onPopState);
  win.addEventListener("hashchange", onHashChange);

  return {
    getCurrentUrlKey() {
      return lastKey;
    },
    getCurrentUrl() {
      return lastUrl;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hist.pushState = origPushState;
      hist.replaceState = origReplaceState;
      win.removeEventListener("popstate", onPopState);
      win.removeEventListener("hashchange", onHashChange);
    }
  };
}
