// SPDX-License-Identifier: Apache-2.0

import { SdkDocumentStore, createSdkIndexedDbStorage, createSdkMemoryStorage } from "./shared/src/sdk/storage.js";
import { InfiniteWhiteboard } from "./shared/src/sdk/whiteboard.js";
import { HL_COLORS, PEN_COLORS } from "./shared/src/sdk/toolbar.js";
import { PAPER_TEMPLATES } from "./shared/src/sdk/shapes.js";
import { getItemObject } from "./shared/src/sdk/selection.js";
import {
  exportStorageToBackupJson,
  exportWhiteboardPageToPngBlob,
  importBackupJsonToStorage,
  triggerFileDownload
} from "./shared/src/sdk/backup.js";
import { computeCaptureCropRect } from "./crop-math.js";

const runtimeApi = globalThis.chrome?.runtime;
const storage = typeof indexedDB !== "undefined"
  ? createSdkIndexedDbStorage("suanxin_ink_ext_board_v1")
  : createSdkMemoryStorage();

const PAPER_ORDER = ["dot", "grid", "ruled", "blank", "chalkboard"];

const state = {
  annotateEnabled: false,
  tool: "pen",
  penColor: "#dc2626",
  hlColor: "#fde047",
  penWidth: 4,
  hlWidth: 22,
  eraserRadius: 14,
  fillHatch: false,
  smartShape: true,
  tempInk: false,
  zoom: 1,
  paperTemplate: "dot"
};

const boardWrap = document.getElementById("board-wrap");
const topbar = document.getElementById("topbar");
const swatchesEl = document.getElementById("swatches");
const pageIndEl = document.getElementById("page-ind");
const zoomIndEl = document.getElementById("zoom-ind");
const urlLabelEl = document.getElementById("url-label");
const toastEl = document.getElementById("toast");
const importFileEl = document.getElementById("import-file");

let toastTimer = null;
function showToast(msg, ms = 2400) {
  toastEl.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.textContent = ""; }, ms);
}

const store = new SdkDocumentStore({
  storage,
  initialUrl: "https://suanxin.local/default"
});

const whiteboard = new InfiniteWhiteboard({
  containerEl: boardWrap,
  getToolConfig: () => ({
    tool: state.tool,
    color: state.tool === "highlighter" ? state.hlColor : state.penColor,
    width: state.tool === "highlighter" ? state.hlWidth : state.penWidth,
    eraserRadius: state.eraserRadius,
    fillHatch: state.fillHatch,
    smartShape: state.smartShape,
    tempInk: state.tempInk,
    rough: true
  }),
  loadImageBlob: (blobId) => storage.getBlob(blobId),
  onViewportChange: (vp) => {
    state.zoom = vp.zoom;
    store.getActiveBoardPage().viewport = { ...vp };
    syncUi();
  },
  onCommitPage: (nextPage) => {
    store.commitBoardChange((page) => {
      page.strokes = nextPage.strokes;
      page.shapes = nextPage.shapes;
      page.images = nextPage.images;
    });
    store.persist();
    syncUi();
  },
  onCommitStrokes: (nextStrokes) => {
    store.commitBoardChange((page) => { page.strokes = nextStrokes; });
    store.persist();
    syncUi();
  },
  onCommitImages: (nextImages) => {
    store.commitBoardChange((page) => { page.images = nextImages; });
    store.persist();
    syncUi();
  },
  onCommitShapes: (nextShapes) => {
    store.commitBoardChange((page) => { page.shapes = nextShapes; });
    store.persist();
    syncUi();
  }
});

function pushSharedState(onResult) {
  runtimeApi?.sendMessage?.({
    type: "SX_UPDATE_STATE",
    patch: {
      annotateEnabled: state.annotateEnabled,
      tool: state.tool,
      penColor: state.penColor,
      hlColor: state.hlColor,
      penWidth: state.penWidth,
      hlWidth: state.hlWidth,
      eraserRadius: state.eraserRadius,
      fillHatch: state.fillHatch,
      smartShape: state.smartShape,
      tempInk: state.tempInk
    }
  }, (resp) => {
    if (onResult) onResult(resp);
  });
}

function syncUi() {
  const snap = store.getSnapshot();
  state.paperTemplate = snap.activeBoardPage?.paperTemplate || "dot";
  const setActive = (act, on) => {
    const el = topbar.querySelector(`[data-act="${act}"]`);
    if (el) el.classList.toggle("active", Boolean(on));
  };

  const annBtn = topbar.querySelector('[data-act="toggleAnnotate"]');
  if (annBtn) {
    annBtn.textContent = state.annotateEnabled ? "网页批注: 开" : "网页批注: 关";
    annBtn.classList.toggle("on-green", state.annotateEnabled);
  }

  const paperBtn = topbar.querySelector('[data-act="cyclePaper"]');
  if (paperBtn) {
    const tpl = PAPER_TEMPLATES[state.paperTemplate] || PAPER_TEMPLATES.dot;
    paperBtn.textContent = `纸底:${tpl.label}`;
  }

  setActive("lockBoard", snap.whiteboardLocked);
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
  setActive("width:2.5", state.penWidth === 2.5);
  setActive("width:4", state.penWidth === 4);
  setActive("width:6.5", state.penWidth === 6.5);

  const palette = state.tool === "highlighter" ? HL_COLORS : PEN_COLORS;
  const activeColor = state.tool === "highlighter" ? state.hlColor : state.penColor;
  swatchesEl.innerHTML = palette
    .map((c) => `<button class="swatch ${c.hex === activeColor ? "active" : ""}" style="background:${c.hex}" data-act="color:${c.hex}" title="${c.label}"></button>`)
    .join("");

  const undoBtn = topbar.querySelector('[data-act="undoBoard"]');
  const redoBtn = topbar.querySelector('[data-act="redoBoard"]');
  if (undoBtn) undoBtn.disabled = !snap.canUndoBoard;
  if (redoBtn) redoBtn.disabled = !snap.canRedoBoard;

  pageIndEl.textContent = `${snap.activeBoardIndex + 1}/${snap.boardPages.length}`;
  zoomIndEl.textContent = `${Math.round((state.zoom || 1) * 100)}%`;
  urlLabelEl.textContent = snap.whiteboardLocked
    ? `🔒 已锁板 (${snap.whiteboardOwnerKey})`
    : `绑定页面: ${snap.urlKey}`;
}

async function pasteImageBlob(blob) {
  state.tool = "browse";
  pushSharedState();
  const blobId = `ext_blob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await storage.saveBlob(blobId, blob);
  await whiteboard.addPastedImageBlob(blobId, blob);
  syncUi();
  showToast("截图已贴入白板");
}

async function cropAndPasteCapturedImage(dataUrl, selection, viewport) {
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = dataUrl;
  });
  const rect = computeCaptureCropRect(
    selection,
    img.naturalWidth,
    img.naturalHeight,
    viewport.width,
    viewport.height
  );
  const canvas = document.createElement("canvas");
  canvas.width = rect.sw;
  canvas.height = rect.sh;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.sw, rect.sh);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  canvas.width = 0;
  canvas.height = 0;
  if (blob) await pasteImageBlob(blob);
}

async function handleAction(act) {
  if (act === "toggleAnnotate") {
    state.annotateEnabled = !state.annotateEnabled;
    pushSharedState((resp) => {
      if (state.annotateEnabled) {
        if (resp?.tabSync?.ok) showToast("左侧网页批注已开启");
        else if (resp?.tabSync?.error === "restricted_page") showToast("系统页不支持批注，请切到普通网页", 3200);
        else showToast("连接网页失败，请刷新左侧网页后重试", 3200);
      } else {
        showToast("网页批注已关闭");
      }
    });
    syncUi();
    return;
  }
  if (act === "regionCapture") {
    runtimeApi?.sendMessage?.({ type: "SX_START_REGION_CAPTURE" }, (resp) => {
      if (resp?.ok) showToast("请在左侧网页拖拽框选区域");
      else showToast("当前页面不支持框选截屏");
    });
    return;
  }
  if (act === "lockBoard") {
    store.setWhiteboardLocked(!store.whiteboardLocked);
    syncUi();
    return;
  }
  if (act.startsWith("tool:")) {
    if (whiteboard.inlineEditor?.isOpen()) whiteboard.inlineEditor.commitAndClose();
    state.tool = act.slice(5);
    pushSharedState();
    syncUi();
    return;
  }
  if (act.startsWith("algo:")) {
    const kind = act.slice(5);
    state.tool = "browse";
    whiteboard.insertAlgorithmPrimitive(kind);
    syncUi();
    return;
  }
  if (act === "insert:web-card") {
    state.tool = "browse";
    whiteboard.insertWebCard("", "互动课件");
    syncUi();
    showToast("已插入网页卡片（双击或点「激活」打开地址栏）");
    return;
  }
  if (act === "toggleFillHatch") {
    state.fillHatch = !state.fillHatch;
    whiteboard.toggleSelectionHatch();
    pushSharedState();
    syncUi();
    return;
  }
  if (act === "toggleSmartShape") {
    state.smartShape = !state.smartShape;
    showToast(state.smartShape ? "智能图形已开启（停顿300ms规整）" : "智能图形已关闭");
    pushSharedState();
    syncUi();
    return;
  }
  if (act === "toggleTempInk") {
    state.tempInk = !state.tempInk;
    showToast(state.tempInk ? "临时笔已开启（1.8秒后淡出）" : "临时笔已关闭");
    pushSharedState();
    syncUi();
    return;
  }
  if (act === "resetCounters") {
    whiteboard.resetNodeCounter();
    whiteboard.resetStepCounter();
    showToast("节点与步骤编号已重置为 1");
    return;
  }
  if (act === "cyclePaper") {
    const idx = PAPER_ORDER.indexOf(state.paperTemplate);
    const nextTpl = PAPER_ORDER[(idx + 1) % PAPER_ORDER.length];
    state.paperTemplate = nextTpl;
    whiteboard.setPaperTemplate(nextTpl);
    store.commitBoardChange((page) => { page.paperTemplate = nextTpl; });
    await store.persist();
    syncUi();
    return;
  }
  if (act.startsWith("color:")) {
    const hex = act.slice(6);
    if (state.tool === "highlighter") state.hlColor = hex;
    else state.penColor = hex;
    whiteboard.applyColorToSelection(hex);
    pushSharedState();
    syncUi();
    return;
  }
  if (act.startsWith("width:")) {
    state.penWidth = Number(act.slice(6));
    whiteboard.applyWidthToSelection(state.penWidth);
    pushSharedState();
    syncUi();
    return;
  }
  if (act === "undoBoard") {
    if (store.undoBoard()) {
      await whiteboard.loadPageData(store.getActiveBoardPage());
      await store.persist();
      syncUi();
    }
    return;
  }
  if (act === "redoBoard") {
    if (store.redoBoard()) {
      await whiteboard.loadPageData(store.getActiveBoardPage());
      await store.persist();
      syncUi();
    }
    return;
  }
  if (act === "undoWeb") {
    runtimeApi?.sendMessage?.({ type: "SX_WEB_COMMAND", command: "undo" });
    return;
  }
  if (act === "clearWeb") {
    runtimeApi?.sendMessage?.({ type: "SX_WEB_COMMAND", command: "clearWeb" });
    showToast("已清空当前网页批注");
    return;
  }
  if (act === "clearBoard") {
    if (whiteboard.clearUnlocked()) {
      await store.persist();
      syncUi();
    }
    return;
  }
  if (act === "pagePrev") {
    if (store.selectBoardPage(store.activeBoardIndex - 1)) {
      await whiteboard.loadPageData(store.getActiveBoardPage());
      await store.persist();
      syncUi();
    }
    return;
  }
  if (act === "pageNext") {
    if (store.selectBoardPage(store.activeBoardIndex + 1)) {
      await whiteboard.loadPageData(store.getActiveBoardPage());
      await store.persist();
      syncUi();
    }
    return;
  }
  if (act === "pageAdd") {
    store.addBoardPage();
    await whiteboard.loadPageData(store.getActiveBoardPage());
    await store.persist();
    syncUi();
    return;
  }
  if (act === "zoomReset") {
    whiteboard.resetView();
    return;
  }
  if (act === "exportPng") {
    const blob = await exportWhiteboardPageToPngBlob(store.getActiveBoardPage(), whiteboard.bitmapCache);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    triggerFileDownload(blob, `suanxin-ext-board-p${store.activeBoardIndex + 1}-${stamp}.png`);
    showToast("已导出高清 PNG");
    return;
  }
  if (act === "exportBackup") {
    await store.persist();
    const payload = await exportStorageToBackupJson(storage);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    triggerFileDownload(blob, `suanxin-ext-backup-${stamp}.json`);
    showToast(`已备份 ${payload.pageCount} 页`);
    return;
  }
  if (act === "importBackup") {
    importFileEl.click();
  }
}

topbar.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  handleAction(btn.dataset.act);
});

importFileEl.addEventListener("change", async () => {
  const file = importFileEl.files?.[0];
  importFileEl.value = "";
  if (!file) return;
  try {
    const json = JSON.parse(await file.text());
    const res = await importBackupJsonToStorage(storage, json);
    const snap = await store.loadCurrent();
    await whiteboard.loadPageData(snap.activeBoardPage);
    syncUi();
    showToast(`已恢复 ${res.importedPages} 页`);
  } catch (err) {
    showToast(`恢复失败: ${err.message}`);
  }
});

// Keyboard shortcuts inside Side Panel (strictly guarded against inline editor & IME)
window.addEventListener("keydown", (e) => {
  if (whiteboard.inlineEditor?.isFocused()) return;
  if (whiteboard.inlineEditor?.isOpen()) {
    whiteboard.inlineEditor.commitAndClose();
  }
  const tag = (e.target?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;

  if (e.key === "Escape" && whiteboard.webCardCtrl?.activeCard) {
    whiteboard.webCardCtrl.deactivate();
    e.preventDefault();
    return;
  }
  if (e.code === "Space") { whiteboard.setSpacePressed(true); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    handleAction(e.shiftKey ? "redoBoard" : "undoBoard");
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    handleAction("redoBoard");
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
    if (whiteboard.cloneSelection()) e.preventDefault();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
    e.preventDefault();
    whiteboard.lockSelectedImage();
    syncUi();
    return;
  }
  if (e.key === "Delete" || e.key === "Backspace") {
    if (whiteboard.deleteSelectedItem()) e.preventDefault();
    return;
  }
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (whiteboard.selection.length === 1 && whiteboard.selection[0].kind === "shape") {
      const sh = getItemObject(whiteboard.selection[0], whiteboard.getPageModel());
      if (sh && !sh.locked) {
        e.preventDefault();
        whiteboard.openEditorForShape(sh);
        return;
      }
    }
  }
  if (e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "n") {
    e.preventDefault();
    handleAction("resetCounters");
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === "p") handleAction("tool:pen");
    else if (k === "h") handleAction("tool:highlighter");
    else if (k === "e") handleAction("tool:eraser");
    else if (k === "k") handleAction("tool:laser");
    else if (k === "v") handleAction("tool:browse");
    else if (k === "l") handleAction("tool:line");
    else if (k === "a") handleAction("tool:arrow");
    else if (k === "r") handleAction("tool:rect");
    else if (k === "d") handleAction("tool:diamond");
    else if (k === "o") handleAction("tool:ellipse");
    else if (k === "t") handleAction("tool:text");
    else if (k === "s") handleAction("tool:array");
    else if (k === "g") handleAction("tool:matrix");
    else if (k === "n") handleAction("tool:graph-node");
    else if (k === "f") handleAction("toggleFillHatch");
    else if (e.key === "PageUp") { e.preventDefault(); handleAction("pagePrev"); }
    else if (e.key === "PageDown") { e.preventDefault(); handleAction("pageNext"); }
    else if (e.key === "[" || e.key === "]") {
      const presets = [2.5, 4, 6.5];
      const cur = Math.max(0, presets.indexOf(state.penWidth));
      const nextIdx = e.key === "[" ? Math.max(0, cur - 1) : Math.min(presets.length - 1, cur + 1);
      handleAction(`width:${presets[nextIdx]}`);
    } else if (/^[1-5]$/.test(e.key)) {
      const palette = state.tool === "highlighter" ? HL_COLORS : PEN_COLORS;
      const chosen = palette[Number(e.key) - 1];
      if (chosen) handleAction(`color:${chosen.hex}`);
    }
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") whiteboard.setSpacePressed(false);
});
window.addEventListener("paste", async (e) => {
  if (whiteboard.inlineEditor?.isOpen()) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type?.startsWith("image/")) {
      const blob = item.getAsFile();
      if (blob) { e.preventDefault(); await pasteImageBlob(blob); break; }
    }
  }
});

// Background messages (URL switch across Tabs, captured region image, synced state)
runtimeApi?.onMessage?.addListener((msg) => {
  (async () => {
    if (!msg || typeof msg.type !== "string") return;
    if (msg.type === "SX_ACTIVE_TAB_URL" && msg.url && /^https?:\/\//i.test(msg.url)) {
      const { switched, snapshot } = await store.switchUrl(msg.url);
      if (switched) {
        await whiteboard.loadPageData(snapshot.activeBoardPage);
      }
      syncUi();
    } else if (msg.type === "SX_CAPTURED_REGION_IMAGE" && msg.dataUrl) {
      await cropAndPasteCapturedImage(msg.dataUrl, msg.selection, msg.viewport);
    } else if (msg.type === "SX_SYNC_STATE" && msg.state) {
      Object.assign(state, msg.state);
      syncUi();
    }
  })();
});

// Initial bootstrap
async function init() {
  if (runtimeApi?.sendMessage) {
    runtimeApi.sendMessage({ type: "SX_GET_STATE" }, async (resp) => {
      if (resp?.ok) {
        Object.assign(state, resp.state || {});
        if (resp.activeTab?.url && /^https?:\/\//i.test(resp.activeTab.url)) {
          await store.switchUrl(resp.activeTab.url);
        }
      }
      const snap = await store.loadCurrent();
      await whiteboard.loadPageData(snap.activeBoardPage);
      syncUi();
    });
  } else {
    const snap = await store.loadCurrent();
    await whiteboard.loadPageData(snap.activeBoardPage);
    syncUi();
  }
}

init();

// Expose handle for automated E2E verification
window.__SUANXIN_EXT_PANEL__ = {
  store,
  whiteboard,
  state,
  handleAction,
  cropAndPasteCapturedImage
};
