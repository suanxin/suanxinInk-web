// SPDX-License-Identifier: Apache-2.0

// Shared tool & annotation state synchronized across Side Panel and active Tab Content Script
let sharedState = {
  annotateEnabled: false,
  tool: "pen",
  penColor: "#dc2626",
  hlColor: "#fde047",
  penWidth: 4,
  hlWidth: 22,
  eraserRadius: 14
};

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

function isInjectableUrl(url) {
  return typeof url === "string" && /^(https?|file):\/\//i.test(url);
}

/**
 * Send a message to a tab's content script.
 * If the tab was already open before the extension was installed/reloaded,
 * automatically inject content-loader.js on the fly via chrome.scripting and retry!
 */
async function sendToTabWithAutoInject(tab, message) {
  if (!tab?.id || !isInjectableUrl(tab.url)) {
    return { ok: false, error: "restricted_page" };
  }
  try {
    const res = await chrome.tabs.sendMessage(tab.id, message);
    return { ok: true, result: res, injected: false };
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content-loader.js"]
      });
      // Allow dynamic import(content-main.js) to register its message listener
      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise((r) => setTimeout(r, 120));
        try {
          const res = await chrome.tabs.sendMessage(tab.id, message);
          return { ok: true, result: res, injected: true };
        } catch {}
      }
      return { ok: false, error: "inject_timeout" };
    } catch (err) {
      return { ok: false, error: err?.message || "inject_failed" };
    }
  }
}

async function pushStateToTab(tab) {
  if (!tab) return { ok: false, error: "no_active_tab" };
  return sendToTabWithAutoInject(tab, { type: "SX_SYNC_STATE", state: sharedState });
}

async function notifySidePanelTabChange(tab) {
  if (!tab || !tab.url) return;
  try {
    await chrome.runtime.sendMessage({
      type: "SX_ACTIVE_TAB_URL",
      tabId: tab.id,
      url: tab.url,
      title: tab.title || ""
    });
  } catch {
    // Side panel may not be open
  }
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await notifySidePanelTabChange(tab);
    if (sharedState.annotateEnabled) {
      await pushStateToTab(tab);
    }
  } catch {}
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.status === "complete")) {
    await notifySidePanelTabChange(tab);
    if (changeInfo.status === "complete" && sharedState.annotateEnabled) {
      await pushStateToTab(tab);
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (!msg || typeof msg.type !== "string") return sendResponse({ ok: false });

    if (msg.type === "SX_GET_STATE") {
      const tab = await getActiveTab();
      return sendResponse({
        ok: true,
        state: sharedState,
        activeTab: tab ? { tabId: tab.id, url: tab.url, title: tab.title } : null
      });
    }

    if (msg.type === "SX_UPDATE_STATE") {
      sharedState = { ...sharedState, ...(msg.patch || {}) };
      const tab = await getActiveTab();
      const syncRes = tab ? await pushStateToTab(tab) : { ok: false, error: "no_active_tab" };
      if (sender.tab) {
        try {
          await chrome.runtime.sendMessage({ type: "SX_SYNC_STATE", state: sharedState });
        } catch {}
      }
      return sendResponse({ ok: true, state: sharedState, tabSync: syncRes });
    }

    if (msg.type === "SX_WEB_COMMAND") {
      const tab = await getActiveTab();
      const res = await sendToTabWithAutoInject(tab, msg);
      return sendResponse(res);
    }

    if (msg.type === "SX_CONTENT_URL_CHANGED" && sender.tab?.active) {
      await notifySidePanelTabChange({
        id: sender.tab.id,
        url: msg.url,
        title: sender.tab.title || ""
      });
      return sendResponse({ ok: true });
    }

    if (msg.type === "SX_START_REGION_CAPTURE") {
      const tab = await getActiveTab();
      const res = await sendToTabWithAutoInject(tab, { type: "SX_BEGIN_CROP_OVERLAY" });
      return sendResponse(res);
    }

    if (msg.type === "SX_CROP_REGION_SELECTED") {
      const windowId = sender.tab?.windowId;
      try {
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
        await chrome.runtime.sendMessage({
          type: "SX_CAPTURED_REGION_IMAGE",
          dataUrl,
          selection: msg.selection,
          viewport: msg.viewport
        });
        return sendResponse({ ok: true });
      } catch (err) {
        return sendResponse({ ok: false, error: err?.message || "capture_failed" });
      }
    }

    return sendResponse({ ok: false, error: "unknown_message" });
  })();
  return true;
});
