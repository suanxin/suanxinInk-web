// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire("/tmp/pw-p21/package.json");
const { chromium } = require("playwright-core");

const rootDir = process.cwd();
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function findChromiumExecutable() {
  for (const p of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const browser = await chromium.launch({
  executablePath: findChromiumExecutable(),
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"]
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
  });

  await page.route("http://board.test/**", (route) => {
    const reqUrl = new URL(route.request().url());
    const rel = reqUrl.pathname === "/" ? "/board.html" : reqUrl.pathname;
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    const ext = path.extname(full);
    return route.fulfill({
      status: 200,
      contentType: MIME[ext] || "application/octet-stream",
      body: fs.readFileSync(full)
    });
  });

  await page.goto("http://board.test/board.html", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(300);

  const result = await page.evaluate(async () => {
    const sdk = window.__SUANXIN_INK__;
    await sdk.readyPromise;
    const initialMode = sdk.getState().mode;
    const deckUrl = window.location.search;

    // Paste a synthetic PNG image onto the standalone whiteboard
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#2563eb";
    ctx.fillRect(0, 0, 160, 90);
    const blob = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
    await sdk.pasteImageBlob(blob);

    const imgBeforeLock = sdk.whiteboard.images[0];
    const lockedOk = sdk.whiteboard.lockSelectedImage();
    const imgAfterLock = sdk.whiteboard.images[0];
    const isLockedFlag = Boolean(imgAfterLock.locked);

    // Verify hitTest skips locked image in browse mode
    const { hitTestImage } = await import("/src/sdk/whiteboard.js");
    const hitWhileLocked = hitTestImage(
      sdk.whiteboard.images,
      imgAfterLock.x + 20,
      imgAfterLock.y + 20
    );

    const unlockedOk = sdk.whiteboard.unlockAllImages();
    const hitAfterUnlock = hitTestImage(
      sdk.whiteboard.images,
      imgAfterLock.x + 20,
      imgAfterLock.y + 20
    );

    return {
      initialMode,
      deckUrl,
      imgId: imgBeforeLock.id,
      lockedOk,
      isLockedFlag,
      hitWhileLocked: Boolean(hitWhileLocked),
      unlockedOk,
      hitAfterUnlock: Boolean(hitAfterUnlock)
    };
  });

  console.log(JSON.stringify({ result, consoleErrors }, null, 2));

  if (consoleErrors.length > 0) throw new Error("Console errors on board.html");
  if (result.initialMode !== "whiteboard") throw new Error("board.html should start in whiteboard mode");
  if (!result.deckUrl.includes("deck=default")) throw new Error("board.html should default to ?deck=default");
  if (!result.lockedOk || !result.isLockedFlag || result.hitWhileLocked) {
    throw new Error("Image lock did not prevent hit testing");
  }
  if (!result.unlockedOk || !result.hitAfterUnlock) {
    throw new Error("Image unlock did not restore hit testing");
  }
} finally {
  await browser.close();
}
