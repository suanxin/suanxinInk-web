// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { computeCaptureCropRect } from "../extension/crop-math.js";

test("P6 extension manifest.json is valid Manifest V3 with side_panel and required permissions", () => {
  const manifestPath = path.resolve("extension/manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.side_panel?.default_path, "sidepanel.html");
  assert.equal(manifest.background?.service_worker, "background.js");
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(manifest.permissions.includes("tabs"));
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.ok(Array.isArray(manifest.web_accessible_resources));
  assert.equal(manifest.icons?.["128"], "icons/icon-128.png");
  assert.equal(manifest.action?.default_icon?.["32"], "icons/icon-32.png");
  for (const sz of [16, 32, 48, 128]) {
    const p = `extension/icons/icon-${sz}.png`;
    assert.equal(fs.existsSync(p), true, `Missing ${p}`);
    const hdr = fs.readFileSync(p).subarray(0, 4);
    assert.deepEqual([...hdr], [0x89, 0x50, 0x4e, 0x47], `Invalid PNG header in ${p}`);
  }
});

test("P6 extension/shared/ core files are synced and match src/ sources", () => {
  const pairs = [
    ["src/core/geometry.js", "extension/shared/src/core/geometry.js"],
    ["src/p3/band-model.js", "extension/shared/src/p3/band-model.js"],
    ["src/sdk/whiteboard.js", "extension/shared/src/sdk/whiteboard.js"],
    ["src/sdk/input-guard.js", "extension/shared/src/sdk/input-guard.js"],
    ["src/sdk/storage.js", "extension/shared/src/sdk/storage.js"],
    ["src/sdk/toolbar.js", "extension/shared/src/sdk/toolbar.js"]
  ];
  for (const [src, synced] of pairs) {
    assert.equal(fs.existsSync(synced), true, `Missing synced file: ${synced}`);
    assert.equal(
      fs.readFileSync(src, "utf8"),
      fs.readFileSync(synced, "utf8"),
      `Out-of-sync module: ${synced}`
    );
  }
});

test("P6 computeCaptureCropRect maps CSS viewport selection to DPR-scaled screenshot pixels", () => {
  // 2x HiDPI screenshot (2560x1600) for a 1280x800 CSS viewport, reversed drag selection
  const rect = computeCaptureCropRect(
    { x1: 400, y1: 300, x2: 100, y2: 150 },
    2560,
    1600,
    1280,
    800
  );
  assert.deepEqual(rect, { sx: 200, sy: 300, sw: 600, sh: 300 });

  // Clamps out-of-bounds selections safely
  const clamped = computeCaptureCropRect(
    { x1: -50, y1: -20, x2: 2000, y2: 1000 },
    1280,
    800,
    1280,
    800
  );
  assert.deepEqual(clamped, { sx: 0, sy: 0, sw: 1280, sh: 800 });
});
