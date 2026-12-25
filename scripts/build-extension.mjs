#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const destRoot = path.join(root, "extension", "shared");

const SHARED_FILES = [
  "src/config.js",
  "src/core/geometry.js",
  "src/p3/band-model.js",
  "src/p3/band-layer.js",
  "src/p3/url-router.js",
  "src/sdk/input-guard.js",
  "src/sdk/storage.js",
  "src/sdk/whiteboard.js",
  "src/sdk/backup.js",
  "src/sdk/perf-hud.js",
  "src/sdk/toolbar.js",
  "src/sdk/shapes.js",
  "src/sdk/connectors.js",
  "src/sdk/selection.js",
  "src/sdk/inline-editor.js",
  "src/sdk/ink-recognizer.js",
  "src/sdk/web-card.js",
  "src/sdk/timer.js"
];

fs.rmSync(destRoot, { recursive: true, force: true });
for (const rel of SHARED_FILES) {
  const srcPath = path.join(root, rel);
  const outPath = path.join(destRoot, rel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.copyFileSync(srcPath, outPath);
}

fs.copyFileSync(path.join(root, "assets", "icon.ico"), path.join(root, "extension", "icon.ico"));
console.log(`Synced ${SHARED_FILES.length} shared core modules into extension/shared/ and icon.ico into extension/`);
