// SPDX-License-Identifier: Apache-2.0

import { normalizeUrlKey } from "../p3/url-router.js";
import { migrateLegacyShapes } from "./shapes.js";

const DEFAULT_DB_NAME = "suanxin_ink_sdk_v1";
const STORE_PAGES = "url_pages";
const STORE_BLOBS = "media_blobs";

function makeEmptyBoardPage(index = 1) {
  return {
    pageId: `page_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: `白板 ${index}`,
    strokes: [],
    shapes: [],
    images: [], // { id, blobId, x, y, width, height }
    paperTemplate: "dot",
    viewport: { offsetX: 0, offsetY: 0, zoom: 1 }
  };
}

export function createSdkMemoryStorage() {
  const pages = new Map();
  const blobs = new Map();
  return {
    async getPage(urlKey) {
      const val = pages.get(urlKey);
      return val ? structuredClone(val) : null;
    },
    async savePage(urlKey, payload) {
      pages.set(urlKey, structuredClone({ ...payload, urlKey, updatedAt: Date.now() }));
    },
    async saveBlob(blobId, blob) {
      blobs.set(blobId, blob);
    },
    async getBlob(blobId) {
      return blobs.get(blobId) || null;
    },
    async deleteBlob(blobId) {
      blobs.delete(blobId);
    },
    async listPages() {
      return Array.from(pages.values()).map((v) => structuredClone(v));
    },
    async clearAll() {
      pages.clear();
      blobs.clear();
    }
  };
}

export function createSdkIndexedDbStorage(dbName = DEFAULT_DB_NAME) {
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          db.createObjectStore(STORE_PAGES, { keyPath: "urlKey" });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS, { keyPath: "blobId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  return {
    async getPage(urlKey) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PAGES, "readonly");
        const req = tx.objectStore(STORE_PAGES).get(urlKey);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },
    async savePage(urlKey, payload) {
      const db = await openDb();
      const record = {
        urlKey,
        webStrokes: payload.webStrokes || [],
        webShapes: payload.webShapes || [],
        boardPages: payload.boardPages || [makeEmptyBoardPage(1)],
        activeBoardIndex: payload.activeBoardIndex ?? 0,
        updatedAt: Date.now()
      };
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PAGES, "readwrite");
        tx.objectStore(STORE_PAGES).put(record);
        tx.oncomplete = () => resolve(record);
        tx.onerror = () => reject(tx.error);
      });
    },
    async saveBlob(blobId, blob) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readwrite");
        tx.objectStore(STORE_BLOBS).put({ blobId, blob, updatedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async getBlob(blobId) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readonly");
        const req = tx.objectStore(STORE_BLOBS).get(blobId);
        req.onsuccess = () => resolve(req.result?.blob || null);
        req.onerror = () => reject(req.error);
      });
    },
    async deleteBlob(blobId) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readwrite");
        tx.objectStore(STORE_BLOBS).delete(blobId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async listPages() {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PAGES, "readonly");
        const req = tx.objectStore(STORE_PAGES).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },
    async clearAll() {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_PAGES, STORE_BLOBS], "readwrite");
        tx.objectStore(STORE_PAGES).clear();
        tx.objectStore(STORE_BLOBS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  };
}

/**
 * Manages URL-keyed webpage annotations, multi-page whiteboard state,
 * independent Undo/Redo stacks, and whiteboard lock across SPA URL switches.
 */
export class SdkDocumentStore {
  constructor({ storage, initialUrl, normalizeOptions = {} }) {
    this.storage = storage;
    this.normalizeOptions = normalizeOptions;
    this.currentUrlKey = normalizeUrlKey(initialUrl, normalizeOptions);
    this.whiteboardOwnerKey = this.currentUrlKey;
    this.whiteboardLocked = false;

    this.webStrokes = [];
    this.webShapes = [];
    this.webScratchSaved = null;
    this.boardPages = [makeEmptyBoardPage(1)];
    this.activeBoardIndex = 0;

    this.webUndo = [];
    this.webRedo = [];
    this.boardUndo = [];
    this.boardRedo = [];
    this.maxUndo = 60;
  }

  getActiveBoardPage() {
    if (!this.boardPages[this.activeBoardIndex]) {
      this.boardPages = [makeEmptyBoardPage(1)];
      this.activeBoardIndex = 0;
    }
    return this.boardPages[this.activeBoardIndex];
  }

  async loadCurrent() {
    const saved = await this.storage.getPage(this.currentUrlKey);
    this.webStrokes = saved?.webStrokes ? structuredClone(saved.webStrokes) : [];
    this.webShapes = saved?.webShapes ? migrateLegacyShapes(structuredClone(saved.webShapes)) : [];
    this.webUndo = [];
    this.webRedo = [];

    if (!this.whiteboardLocked) {
      this.boardPages = saved?.boardPages?.length
        ? structuredClone(saved.boardPages).map((bp) => ({ ...bp, shapes: migrateLegacyShapes(bp.shapes || []) }))
        : [makeEmptyBoardPage(1)];
      this.activeBoardIndex = Math.min(
        Math.max(0, saved?.activeBoardIndex ?? 0),
        this.boardPages.length - 1
      );
      this.whiteboardOwnerKey = this.currentUrlKey;
      this.boardUndo = [];
      this.boardRedo = [];
    }
    return this.getSnapshot();
  }

  async persist() {
    const curExisting = await this.storage.getPage(this.currentUrlKey);
    const persistWebStrokes = this.webScratchSaved ? this.webScratchSaved.webStrokes : this.webStrokes;
    const persistWebShapes = this.webScratchSaved ? this.webScratchSaved.webShapes : this.webShapes;
    await this.storage.savePage(this.currentUrlKey, {
      webStrokes: persistWebStrokes,
      webShapes: persistWebShapes,
      boardPages: this.whiteboardOwnerKey === this.currentUrlKey
        ? this.boardPages
        : (curExisting?.boardPages || [makeEmptyBoardPage(1)]),
      activeBoardIndex: this.whiteboardOwnerKey === this.currentUrlKey
        ? this.activeBoardIndex
        : (curExisting?.activeBoardIndex ?? 0)
    });

    if (this.whiteboardLocked && this.whiteboardOwnerKey !== this.currentUrlKey) {
      const ownerExisting = await this.storage.getPage(this.whiteboardOwnerKey);
      await this.storage.savePage(this.whiteboardOwnerKey, {
        webStrokes: ownerExisting?.webStrokes || [],
        webShapes: ownerExisting?.webShapes || [],
        boardPages: this.boardPages,
        activeBoardIndex: this.activeBoardIndex
      });
    }
  }

  async switchUrl(nextUrl) {
    const nextKey = normalizeUrlKey(nextUrl, this.normalizeOptions);
    if (nextKey === this.currentUrlKey) {
      return { switched: false, snapshot: this.getSnapshot() };
    }
    if (this.webScratchSaved) {
      this.exitWebScratch();
    }
    await this.persist();
    this.currentUrlKey = nextKey;
    const saved = await this.storage.getPage(this.currentUrlKey);
    this.webStrokes = saved?.webStrokes ? structuredClone(saved.webStrokes) : [];
    this.webShapes = saved?.webShapes ? migrateLegacyShapes(structuredClone(saved.webShapes)) : [];
    this.webUndo = [];
    this.webRedo = [];

    if (!this.whiteboardLocked) {
      this.boardPages = saved?.boardPages?.length
        ? structuredClone(saved.boardPages).map((bp) => ({ ...bp, shapes: migrateLegacyShapes(bp.shapes || []) }))
        : [makeEmptyBoardPage(1)];
      this.activeBoardIndex = Math.min(
        Math.max(0, saved?.activeBoardIndex ?? 0),
        this.boardPages.length - 1
      );
      this.whiteboardOwnerKey = this.currentUrlKey;
      this.boardUndo = [];
      this.boardRedo = [];
    }
    return { switched: true, snapshot: this.getSnapshot() };
  }

  setWhiteboardLocked(locked) {
    this.whiteboardLocked = Boolean(locked);
  }

  isWebScratchActive() {
    return Boolean(this.webScratchSaved);
  }

  /**
   * Enter an ephemeral webpage annotation scratch session (e.g. pane-contained fullscreen widget).
   * Backs up current webpage annotations & undo stacks without touching the whiteboard.
   */
  enterWebScratch() {
    if (this.webScratchSaved) return false;
    this.webScratchSaved = {
      webStrokes: structuredClone(this.webStrokes),
      webShapes: structuredClone(this.webShapes),
      webUndo: structuredClone(this.webUndo),
      webRedo: structuredClone(this.webRedo)
    };
    this.webStrokes = [];
    this.webShapes = [];
    this.webUndo = [];
    this.webRedo = [];
    return true;
  }

  /**
   * Exit ephemeral scratch session: discards temporary webpage annotations and restores the original page state.
   */
  exitWebScratch() {
    if (!this.webScratchSaved) return false;
    const saved = this.webScratchSaved;
    this.webScratchSaved = null;
    this.webStrokes = saved.webStrokes;
    this.webShapes = saved.webShapes;
    this.webUndo = saved.webUndo;
    this.webRedo = saved.webRedo;
    return true;
  }

  // --- Independent Undo / Redo for Webpage Annotations ---
  commitWebChange(nextWebStrokes, nextWebShapes = null) {
    this.webUndo.push({
      strokes: structuredClone(this.webStrokes),
      shapes: structuredClone(this.webShapes)
    });
    if (this.webUndo.length > this.maxUndo) this.webUndo.shift();
    this.webRedo = [];
    this.webStrokes = structuredClone(nextWebStrokes);
    if (nextWebShapes !== null) {
      this.webShapes = structuredClone(nextWebShapes);
    }
  }

  undoWeb() {
    if (this.webUndo.length === 0) return false;
    this.webRedo.push({
      strokes: structuredClone(this.webStrokes),
      shapes: structuredClone(this.webShapes)
    });
    const prev = this.webUndo.pop();
    this.webStrokes = Array.isArray(prev) ? prev : prev.strokes;
    this.webShapes = Array.isArray(prev) ? [] : (prev.shapes || []);
    return true;
  }

  redoWeb() {
    if (this.webRedo.length === 0) return false;
    this.webUndo.push({
      strokes: structuredClone(this.webStrokes),
      shapes: structuredClone(this.webShapes)
    });
    const next = this.webRedo.pop();
    this.webStrokes = Array.isArray(next) ? next : next.strokes;
    this.webShapes = Array.isArray(next) ? [] : (next.shapes || []);
    return true;
  }

  // --- Independent Undo / Redo for Whiteboard ---
  commitBoardChange(mutator) {
    const page = this.getActiveBoardPage();
    this.boardUndo.push({
      pageIndex: this.activeBoardIndex,
      strokes: structuredClone(page.strokes),
      shapes: structuredClone(page.shapes || []),
      images: structuredClone(page.images)
    });
    if (this.boardUndo.length > this.maxUndo) this.boardUndo.shift();
    this.boardRedo = [];
    mutator(page);
  }

  undoBoard() {
    if (this.boardUndo.length === 0) return false;
    const prev = this.boardUndo.pop();
    const curPage = this.boardPages[prev.pageIndex];
    if (!curPage) return false;
    this.boardRedo.push({
      pageIndex: prev.pageIndex,
      strokes: structuredClone(curPage.strokes),
      shapes: structuredClone(curPage.shapes || []),
      images: structuredClone(curPage.images)
    });
    this.activeBoardIndex = prev.pageIndex;
    curPage.strokes = prev.strokes;
    curPage.shapes = prev.shapes || [];
    curPage.images = prev.images;
    return true;
  }

  redoBoard() {
    if (this.boardRedo.length === 0) return false;
    const next = this.boardRedo.pop();
    const curPage = this.boardPages[next.pageIndex];
    if (!curPage) return false;
    this.boardUndo.push({
      pageIndex: next.pageIndex,
      strokes: structuredClone(curPage.strokes),
      shapes: structuredClone(curPage.shapes || []),
      images: structuredClone(curPage.images)
    });
    this.activeBoardIndex = next.pageIndex;
    curPage.strokes = next.strokes;
    curPage.shapes = next.shapes || [];
    curPage.images = next.images;
    return true;
  }

  // --- Multi-page Whiteboard ---
  addBoardPage() {
    const page = makeEmptyBoardPage(this.boardPages.length + 1);
    this.boardPages.push(page);
    this.activeBoardIndex = this.boardPages.length - 1;
    return page;
  }

  selectBoardPage(index) {
    if (index < 0 || index >= this.boardPages.length) return false;
    this.activeBoardIndex = index;
    return true;
  }

  getSnapshot() {
    return {
      urlKey: this.currentUrlKey,
      whiteboardOwnerKey: this.whiteboardOwnerKey,
      whiteboardLocked: this.whiteboardLocked,
      webStrokes: this.webStrokes,
      webShapes: this.webShapes,
      webScratchActive: this.isWebScratchActive(),
      boardPages: this.boardPages,
      activeBoardIndex: this.activeBoardIndex,
      activeBoardPage: this.getActiveBoardPage(),
      canUndoWeb: this.webUndo.length > 0,
      canRedoWeb: this.webRedo.length > 0,
      canUndoBoard: this.boardUndo.length > 0,
      canRedoBoard: this.boardRedo.length > 0
    };
  }
}
