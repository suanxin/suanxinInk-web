// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";

import { createSdkMemoryStorage } from "../src/sdk/storage.js";
import {
  computeWhiteboardPageBounds,
  exportStorageToBackupJson,
  importBackupJsonToStorage
} from "../src/sdk/backup.js";
import { snapToolbarPosition } from "../src/sdk/toolbar.js";

test("P5 JSON backup roundtrip preserves URL pages, strokes, and binary media blobs", async () => {
  const srcStorage = createSdkMemoryStorage();
  const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  await srcStorage.saveBlob("blob_img_1", new Blob([sampleBytes], { type: "image/png" }));
  await srcStorage.savePage("https://suanxin.xyz/problem/1001", {
    webStrokes: [{ id: "w1", tool: "pen", color: "#dc2626", width: 4, points: [{ x: 10, y: 20, pressure: 0.5 }] }],
    boardPages: [{
      pageId: "p1",
      title: "白板 1",
      strokes: [{ id: "b1", tool: "pen", color: "#2563eb", width: 4, points: [{ x: 30, y: 40, pressure: 0.6 }] }],
      images: [{ id: "img1", blobId: "blob_img_1", x: 100, y: 120, width: 200, height: 100 }],
      viewport: { offsetX: -50, offsetY: 20, zoom: 1.25 }
    }],
    activeBoardIndex: 0
  });

  const backup = await exportStorageToBackupJson(srcStorage);
  assert.equal(backup.schema, "suanxin-ink-backup-v1");
  assert.equal(backup.pageCount, 1);
  assert.equal(backup.blobCount, 1);

  const dstStorage = createSdkMemoryStorage();
  const imported = await importBackupJsonToStorage(dstStorage, backup);
  assert.equal(imported.importedPages, 1);
  assert.equal(imported.importedBlobs, 1);

  const restoredPage = await dstStorage.getPage("https://suanxin.xyz/problem/1001");
  assert.equal(restoredPage.webStrokes[0].id, "w1");
  assert.equal(restoredPage.boardPages[0].strokes[0].id, "b1");
  assert.equal(restoredPage.boardPages[0].images[0].blobId, "blob_img_1");

  const restoredBlob = await dstStorage.getBlob("blob_img_1");
  assert.ok(restoredBlob);
  const restoredBytes = new Uint8Array(await restoredBlob.arrayBuffer());
  assert.deepEqual(Array.from(restoredBytes), Array.from(sampleBytes));
});

test("P5 backup importer rejects invalid schema payloads", async () => {
  const storage = createSdkMemoryStorage();
  await assert.rejects(
    () => importBackupJsonToStorage(storage, { schema: "wrong-v0", pages: [] }),
    /schema/
  );
});

test("P5 computeWhiteboardPageBounds covers strokes and images with fallback for empty page", () => {
  const empty = computeWhiteboardPageBounds({ strokes: [], images: [] }, 1000, 600);
  assert.equal(empty.empty, true);
  assert.equal(empty.width, 1000);
  assert.equal(empty.height, 600);

  const filled = computeWhiteboardPageBounds({
    strokes: [{ points: [{ x: 50, y: 60 }, { x: 250, y: 160 }], width: 4 }],
    images: [{ x: 400, y: 300, width: 100, height: 80 }]
  });
  assert.equal(filled.empty, false);
  assert.ok(filled.minX < 50);
  assert.ok(filled.minY < 60);
  assert.ok(filled.minX + filled.width >= 500);
  assert.ok(filled.minY + filled.height >= 380);
});

test("P5 snapToolbarPosition clamps inside viewport and snaps to nearest edge", () => {
  const topSnap = snapToolbarPosition(300, 22, 600, 40, 1280, 800, 14);
  assert.equal(topSnap.edge, "top");
  assert.equal(topSnap.top, 14);

  const bottomSnap = snapToolbarPosition(300, 740, 600, 40, 1280, 800, 14);
  assert.equal(bottomSnap.edge, "bottom");
  assert.equal(bottomSnap.top, 800 - 40 - 14);

  const leftSnap = snapToolbarPosition(-50, 380, 400, 40, 1280, 800, 14);
  assert.equal(leftSnap.edge, "left");
  assert.equal(leftSnap.left, 14);
});

import { getNextPenWidth } from "../src/sdk/toolbar.js";

test("P5 getNextPenWidth cycles cleanly across thin (2.5) -> medium (4) -> thick (6.5) -> thin", () => {
  assert.equal(getNextPenWidth(2.5), 4);
  assert.equal(getNextPenWidth(4), 6.5);
  assert.equal(getNextPenWidth(6.5), 2.5);
  assert.equal(getNextPenWidth(99), 4); // fallback to medium
});

import { PERMANENT_BW_COLORS, CATEGORY_WIDTH_PRESETS } from "../src/sdk/toolbar.js";

test("P5 toolbar exposes permanent pure black/white swatches and 3 category width preset tiers", () => {
  assert.deepEqual(PERMANENT_BW_COLORS.map((c) => c.hex), ["#000000", "#FFFFFF"]);
  assert.equal(CATEGORY_WIDTH_PRESETS.pen.length, 4);
  assert.equal(CATEGORY_WIDTH_PRESETS.shape.length, 4);
  assert.equal(CATEGORY_WIDTH_PRESETS.algo.length, 4);
});

import { buildPenShellSvg } from "../src/sdk/toolbar.js";

test("P5 buildPenShellSvg renders crisp horizontal and vertical pen silhouettes with dynamic nib color", () => {
  const hSvg = buildPenShellSvg(520, 48, "horizontal", { nibColor: "#1677FF", strokeColor: "#F59E0B", strokeWidth: 1.6 });
  assert.ok(hSvg.includes('viewBox="0 0 520 48"'));
  assert.ok(hSvg.includes('fill="#1677FF"'));
  assert.ok(hSvg.includes('stroke="#F59E0B"'));
  assert.ok(hSvg.includes("clipPath"));
  assert.ok(hSvg.includes('preserveAspectRatio="none"'));

  const vSvg = buildPenShellSvg(48, 500, "vertical", { nibColor: "#F59E0B" });
  assert.ok(vSvg.includes('viewBox="0 0 48 500"'));
  assert.ok(vSvg.includes('fill="#F59E0B"'));
});

import { shouldDismissPanelsForPath, resolvePanelClickAction } from "../src/sdk/toolbar.js";

test("P5 shouldDismissPanelsForPath hides menus on blank area clicks and preserves open panel/trigger clicks", () => {
  const penEl = { id: "pen-panel" };
  const penTrigger = { id: "pen-combo" };
  const shapeEl = { id: "shape-panel" };
  const shapeTrigger = { id: "shape-combo" };
  const blankCanvas = { id: "canvas" };
  const barGap = { id: "bar" };
  const panels = {
    pen: { el: penEl, trigger: penTrigger },
    shape: { el: shapeEl, trigger: shapeTrigger }
  };

  assert.equal(shouldDismissPanelsForPath([blankCanvas], panels, null), false);
  assert.equal(shouldDismissPanelsForPath([blankCanvas], panels, "pen"), true);
  assert.equal(shouldDismissPanelsForPath([barGap], panels, "pen"), true);
  assert.equal(shouldDismissPanelsForPath([penEl, barGap], panels, "pen"), false);
  assert.equal(shouldDismissPanelsForPath([penTrigger, barGap], panels, "pen"), false);
  assert.equal(shouldDismissPanelsForPath([shapeTrigger, barGap], panels, "pen"), false);
});

test("P5 resolvePanelClickAction preserves click toggle and promotes freshly hover-opened menus", () => {
  assert.equal(resolvePanelClickAction({ openPanelName: null, panelOpenedBy: null, panelOpenedAt: 0 }, "pen", 1000), "open");
  assert.equal(resolvePanelClickAction({ openPanelName: "shape", panelOpenedBy: "hover", panelOpenedAt: 950 }, "pen", 1000), "open");
  assert.equal(resolvePanelClickAction({ openPanelName: "pen", panelOpenedBy: "hover", panelOpenedAt: 900 }, "pen", 1050), "promote");
  assert.equal(resolvePanelClickAction({ openPanelName: "pen", panelOpenedBy: "hover", panelOpenedAt: 500 }, "pen", 1050), "close");
  assert.equal(resolvePanelClickAction({ openPanelName: "pen", panelOpenedBy: "click", panelOpenedAt: 1000 }, "pen", 1050), "close");
});

import { computePopoverPosition } from "../src/sdk/toolbar.js";

test("P5 computePopoverPosition anchors popover directly to its trigger and clamps within viewport", () => {
  const viewport = { width: 1280, height: 800 };
  const barBottom = { left: 360, top: 738, right: 920, bottom: 786, width: 560, height: 48 };
  const modeTrigger = { left: 404, top: 743, right: 440, bottom: 781, width: 36, height: 38 };
  const panelSize = { width: 190, height: 96 };

  // Horizontal bottom dock: aligns directly above modeTrigger (center 422 -> left 327 -> relLeft -33)
  const hPos = computePopoverPosition(barBottom, modeTrigger, panelSize, viewport, "horizontal");
  assert.equal(hPos.placement, "top");
  assert.equal(hPos.left, -33);
  assert.equal(hPos.bottom, 56);
  assert.equal(hPos.top, null);

  // Horizontal top dock: flips below bar
  const barTop = { left: 360, top: 14, right: 920, bottom: 62, width: 560, height: 48 };
  const topTrigger = { left: 404, top: 19, right: 440, bottom: 57, width: 36, height: 38 };
  const flipPos = computePopoverPosition(barTop, topTrigger, panelSize, viewport, "horizontal");
  assert.equal(flipPos.placement, "bottom");
  assert.equal(flipPos.top, 56);
  assert.equal(flipPos.bottom, null);

  // Vertical right dock: opens to the left aligned to trigger Y
  const barVertRight = { left: 1218, top: 150, right: 1266, bottom: 650, width: 48, height: 500 };
  const vTrigger = { left: 1224, top: 200, right: 1260, bottom: 236, width: 36, height: 36 };
  const vPos = computePopoverPosition(barVertRight, vTrigger, panelSize, viewport, "vertical");
  assert.equal(vPos.placement, "left");
  assert.equal(vPos.right, 56);
  assert.equal(vPos.top, 20);
});
