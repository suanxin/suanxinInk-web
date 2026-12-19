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

// Open Chrome Side Panel automatically when clicking the toolbar extension icon
if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

async function pushStateToTab(tabId) {
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "SX_SYNC_STATE", state: sharedState });
  } catch {
    // Restricted pages (chrome://, Chrome Web Store) cannot receive content script messages
  }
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
    await pushStateToTab(tabId);
  } catch {}
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.status === "complete")) {
    await notifySidePanelTabChange(tab);
    if (changeInfo.status === "complete") {
      await pushStateToTab(tabId);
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
      if (tab?.id) await pushStateToTab(tab.id);
      // Broadcast to side panel as well if update originated from content script
      if (sender.tab) {
        try {
          await chrome.runtime.sendMessage({ type: "SX_SYNC_STATE", state: sharedState });
        } catch {}
      }
      return sendResponse({ ok: true, state: sharedState });
    }

    if (msg.type === "SX_WEB_COMMAND") {
      const tab = await getActiveTab();
      if (!tab?.id) return sendResponse({ ok: false, error: "no_active_tab" });
      try {
        const res = await chrome.tabs.sendMessage(tab.id, msg);
        return sendResponse({ ok: true, result: res });
      } catch (err) {
        return sendResponse({ ok: false, error: err?.message || "tab_unreachable" });
      }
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
      if (!tab?.id) return sendResponse({ ok: false, error: "no_active_tab" });
      try {
        await chrome.tabs.sendMessage(tab.id, { type: "SX_BEGIN_CROP_OVERLAY" });
        return sendResponse({ ok: true });
      } catch (err) {
        return sendResponse({ ok: false, error: err?.message || "tab_unreachable" });
      }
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
