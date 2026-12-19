// SPDX-License-Identifier: Apache-2.0
// Minimal MV3 ESM content script bootstrapper (avoids bundling dependencies)
if (!window.__SUANXIN_INK_EXT_LOADED__) {
  window.__SUANXIN_INK_EXT_LOADED__ = true;
  import(chrome.runtime.getURL("content-main.js")).catch((err) => {
    console.warn("[Suanxin Ink] Failed to load content-main.js:", err);
  });
}
