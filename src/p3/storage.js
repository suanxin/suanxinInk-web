// SPDX-License-Identifier: Apache-2.0

import { normalizeUrlKey } from "./url-router.js";

const DEFAULT_DB_NAME = "suanxin_ink_p3_lab";
const STORE_NAME = "url_pages";

export function createMemoryStorage() {
  const map = new Map();
  return {
    async getPage(urlKey) {
      const val = map.get(urlKey);
      return val ? structuredClone(val) : null;
    },
    async savePage(urlKey, payload) {
      map.set(urlKey, structuredClone({ ...payload, urlKey, updatedAt: Date.now() }));
    },
    async deletePage(urlKey) {
      map.delete(urlKey);
    },
    async listPages() {
      return Array.from(map.values()).map((v) => structuredClone(v));
    },
    async clearAll() {
      map.clear();
    }
  };
}

export function createIndexedDbStorage(dbName = DEFAULT_DB_NAME) {
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "urlKey" });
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
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(urlKey);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },
    async savePage(urlKey, payload) {
      const db = await openDb();
      const record = {
        urlKey,
        webStrokes: payload.webStrokes || [],
        whiteboardStrokes: payload.whiteboardStrokes || [],
        updatedAt: Date.now()
      };
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve(record);
        tx.onerror = () => reject(tx.error);
      });
    },
    async deletePage(urlKey) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(urlKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async listPages() {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },
    async clearAll() {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  };
}

/**
 * Coordinates URL-keyed web annotations and whiteboard strokes with
 * independent undo stacks and optional whiteboard lock across URL changes.
 */
export function createUrlStateController({ storage, initialUrl, normalizeOptions = {} }) {
  let currentUrlKey = normalizeUrlKey(initialUrl, normalizeOptions);
  let whiteboardOwnerKey = currentUrlKey;
  let whiteboardLocked = false;
  let webStrokes = [];
  let whiteboardStrokes = [];

  async function loadCurrent() {
    const saved = await storage.getPage(currentUrlKey);
    webStrokes = saved?.webStrokes ? structuredClone(saved.webStrokes) : [];
    if (!whiteboardLocked) {
      whiteboardStrokes = saved?.whiteboardStrokes ? structuredClone(saved.whiteboardStrokes) : [];
      whiteboardOwnerKey = currentUrlKey;
    }
    return getSnapshot();
  }

  async function persistCurrent() {
    const existing = await storage.getPage(currentUrlKey);
    await storage.savePage(currentUrlKey, {
      webStrokes,
      whiteboardStrokes: whiteboardOwnerKey === currentUrlKey
        ? whiteboardStrokes
        : (existing?.whiteboardStrokes || [])
    });
    if (whiteboardLocked && whiteboardOwnerKey !== currentUrlKey) {
      const ownerRecord = await storage.getPage(whiteboardOwnerKey);
      await storage.savePage(whiteboardOwnerKey, {
        webStrokes: ownerRecord?.webStrokes || [],
        whiteboardStrokes
      });
    }
  }

  async function switchUrl(nextUrl) {
    const nextKey = normalizeUrlKey(nextUrl, normalizeOptions);
    if (nextKey === currentUrlKey) {
      return { switched: false, urlKey: currentUrlKey, snapshot: getSnapshot() };
    }
    await persistCurrent();
    currentUrlKey = nextKey;
    const saved = await storage.getPage(currentUrlKey);
    webStrokes = saved?.webStrokes ? structuredClone(saved.webStrokes) : [];
    if (!whiteboardLocked) {
      whiteboardStrokes = saved?.whiteboardStrokes ? structuredClone(saved.whiteboardStrokes) : [];
      whiteboardOwnerKey = currentUrlKey;
    }
    return { switched: true, urlKey: currentUrlKey, snapshot: getSnapshot() };
  }

  function setWhiteboardLocked(locked) {
    whiteboardLocked = Boolean(locked);
  }

  function setWebStrokes(next) {
    webStrokes = next;
  }

  function setWhiteboardStrokes(next) {
    whiteboardStrokes = next;
  }

  function getSnapshot() {
    return {
      urlKey: currentUrlKey,
      whiteboardOwnerKey,
      whiteboardLocked,
      webStrokes,
      whiteboardStrokes
    };
  }

  return {
    loadCurrent,
    persistCurrent,
    switchUrl,
    setWhiteboardLocked,
    setWebStrokes,
    setWhiteboardStrokes,
    getSnapshot
  };
}
