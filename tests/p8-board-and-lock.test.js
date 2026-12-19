// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { hitTestImage } from "../src/sdk/whiteboard.js";

test("P8 hitTestImage skips locked background images unless includeLocked is true", () => {
  const images = [
    { id: "bg", x: 0, y: 0, width: 400, height: 300, locked: true },
    { id: "fg", x: 100, y: 100, width: 120, height: 80, locked: false }
  ];

  // Clicking on the locked background outside fg returns null
  assert.equal(hitTestImage(images, 20, 20), null);
  // Clicking on unlocked fg hits fg
  assert.equal(hitTestImage(images, 150, 140), images[1]);
  // With includeLocked = true, clicking on locked background hits bg
  assert.equal(hitTestImage(images, 20, 20, true), images[0]);
});

test("P8 standalone board.html exists and mounts SDK in whiteboard mode", () => {
  const html = fs.readFileSync(path.join(process.cwd(), "board.html"), "utf8");
  assert.ok(html.includes("mountSuanxinInk"));
  assert.ok(html.includes('initialMode: "whiteboard"'));
});
