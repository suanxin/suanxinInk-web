// SPDX-License-Identifier: Apache-2.0
// Usage: node experiments/run-p2.mjs --mode smoke|full|heavy [--group id,id] [--headed] [--out path]
// Requires an existing Playwright install (local or global) and Chrome; no project runtime dependency is added.

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildGroups } from "./p2-matrix.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
function arg(name, fallback = null) { const index = args.indexOf("--" + name); return index >= 0 ? args[index + 1] : fallback; }
const mode = arg("mode", "smoke");
const headed = args.includes("--headed");
const selectedIds = (arg("group") || "").split(",").filter(Boolean);
const outPath = path.resolve(root, arg("out", `experiments/results/p2-raw-${mode}.json`));
const artifactsDir = path.join(root, "experiments", "artifacts");

async function loadPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
  candidates.push("playwright", "playwright-core");
  try {
    const globalRoot = process.platform === "win32"
      ? execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm root -g"], { encoding: "utf8", timeout: 15000, windowsHide: true, cwd: process.env.SystemRoot || "C:\\Windows" }).trim()
      : execFileSync("npm", ["root", "-g"], { encoding: "utf8", timeout: 15000 }).trim();
    if (globalRoot) {
      candidates.push(path.join(globalRoot, "playwright", "index.js"));
      candidates.push(path.join(globalRoot, "playwright-core", "index.js"));
    }
  } catch (error) { /* fall through to local specifiers */ }
  for (const candidate of candidates) {
    try {
      const module = candidate.startsWith("playwright") ? await import(candidate) : await import(pathToFileURL(candidate).href);
      const playwright = module.default && module.default.chromium ? module.default : module;
      if (playwright.chromium) return playwright;
    } catch (error) { /* try next candidate */ }
  }
  throw new Error("Playwright not found. Set PLAYWRIGHT_MODULE or install playwright globally.");
}

function findChrome() {
  const candidates = [process.env.CHROME_PATH, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"].filter(Boolean);
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  throw new Error("Chrome not found. Set CHROME_PATH.");
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}

async function waitForUrl(url, timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try { const response = await fetch(url); if (response.ok) return; } catch (error) { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("server did not start: " + url);
}

const playwright = await loadPlaywright();
const chromePath = findChrome();
const port = await getFreePort();
const serverProcess = spawn(process.execPath, [path.join(root, "scripts", "serve.mjs")], {
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
  stdio: "ignore", windowsHide: true
});
const baseUrl = `http://127.0.0.1:${port}`;
await waitForUrl(baseUrl + "/p2.html");

const browser = await playwright.chromium.launch({
  executablePath: chromePath,
  headless: !headed,
  args: ["--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"]
});

const raw = {
  schema: "suanxin-ink-p2-run@1",
  generatedAt: new Date().toISOString(),
  mode,
  environment: {
    node: process.version,
    platform: process.platform,
    osRelease: os.release(),
    cpu: os.cpus()[0]?.model || null,
    cpuCount: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
    chromePath,
    browserVersion: browser.version(),
    playwright: process.env.PLAYWRIGHT_MODULE || "resolved by runner",
    headless: !headed,
    launchArgs: ["--ignore-gpu-blocklist", "--enable-gpu-rasterization"],
    page: null,
    refresh: null,
    dprContexts: []
  },
  groups: []
};

let activeGroup = null;
let page = null;

async function persist() {
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, JSON.stringify(raw));
}

async function setupPage(context) {
  const newPage = await context.newPage();
  newPage.setDefaultTimeout(120000);
  const errors = [];
  newPage.on("pageerror", (error) => errors.push("pageerror: " + error.message));
  newPage.on("console", (message) => { if (message.type() === "error") errors.push("console: " + message.text()); });
  await newPage.goto(baseUrl + "/p2.html", { waitUntil: "networkidle" });
  await newPage.waitForFunction(() => window.P2Lab && window.P2Lab.isInitialized(), null, { timeout: 15000 });
  return { page: newPage, errors };
}

const groups = buildGroups(mode).filter((group) => !selectedIds.length || selectedIds.includes(group.id));
const dprs = [...new Set(groups.map((group) => group.dpr || 1))];
try {
  for (const dpr of dprs) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 945 }, deviceScaleFactor: dpr });
    const setup = await setupPage(context);
    page = setup.page;
    const environment = await page.evaluate(() => window.P2Lab.getEnvironment());
    const refresh = await page.evaluate(() => window.P2Lab.calibrateRefresh(45));
    raw.environment.page = environment;
    raw.environment.refresh = refresh;
    raw.environment.dprContexts.push({ dpr, refresh, userAgent: environment.userAgent });
    console.log(`context dpr=${dpr} refresh=${refresh.refreshMs.toFixed(3)}ms (${refresh.estimatedHz.toFixed(1)}Hz) gpu=${environment.webgl?.unmaskedRenderer || "unknown"}`);
    const contextGroups = groups.filter((group) => (group.dpr || 1) === dpr);
    for (const group of contextGroups) {
      activeGroup = { id: group.id, scene: group.scene, scenario: group.scenario, status: "running" };
      raw.groups.push(activeGroup);
      try {
        await page.goto(baseUrl + "/p2.html", { waitUntil: "networkidle" });
        await page.waitForFunction(() => window.P2Lab && window.P2Lab.isInitialized(), null, { timeout: 15000 });
        setup.errors.length = 0;
        const prepared = await page.evaluate((spec) => window.P2Lab.prepareScene(spec), group.scene);
        activeGroup.prepare = prepared;
        activeGroup.runs = [];
        console.log(`group ${group.id} count=${group.scene.count} ${group.scene.distribution} ${group.scenario} gen=${prepared.generationMs.toFixed(1)}ms index=${prepared.indexBuildMs.toFixed(1)}ms visible=${prepared.visibleInitial}`);
        if (group.quality) {
          activeGroup.quality = await page.evaluate(() => window.P2Lab.qualityCheck({ threshold: 8 }));
          console.log(`  quality ${group.id}: ${activeGroup.quality.results.filter((r) => r.strategy !== "A").map((r) => `${r.strategy}@${r.viewport.zoom}=${r.diff.changedPercent.toFixed(3)}%`).join(" ")}`);
        }
        if (group.previewQuality) {
          activeGroup.previewQuality = await page.evaluate(() => window.P2Lab.previewQualityCheck({ threshold: 8 }));
        }
        if (group.artifacts) {
          await fsp.mkdir(artifactsDir, { recursive: true });
          for (const [strategy, viewport, label] of [
            ["A", { cx: 0, cy: 0, zoom: 1 }, "initial"],
            ["B", { cx: 0, cy: 0, zoom: 1 }, "initial"],
            ["C", { cx: 0, cy: 0, zoom: 1 }, "initial"],
            ["A", { cx: 0, cy: 0, zoom: 1.5 }, "zoom15"],
            ["C", { cx: 0, cy: 0, zoom: 1.5 }, "zoom15"]
          ]) {
            const dataUrl = await page.evaluate(({ strategy, viewport }) => window.P2Lab.capturePng(strategy, viewport), { strategy, viewport });
            const name = `${group.id}-${strategy}-${label}.png`;
            await fsp.writeFile(path.join(artifactsDir, name), Buffer.from(dataUrl.split(",")[1], "base64"));
          }
        }
        const repeats = group.repeats || 1;
        for (let repeat = 0; repeat < repeats; repeat++) {
          const order = group.strategies || ["A", "B", "C"];
          const rotation = repeat % order.length;
          const rotated = order.slice(rotation).concat(order.slice(0, rotation));
          for (const strategy of rotated) {
            const startedAt = Date.now();
            const run = await page.evaluate(({ strategy, scenario, durationMs, refreshMs }) => window.P2Lab.runScenario({ strategy, scenario, durationMs, refreshMs }), {
              strategy, scenario: group.scenario, durationMs: group.durationMs, refreshMs: refresh.refreshMs
            });
            run.group = group.id;
            run.repeat = repeat;
            run.wallMs = Date.now() - startedAt;
            run.dpr = dpr;
            activeGroup.runs.push(run);
            const fs = run.frameSummary;
            console.log(`  ${group.id} r${repeat} ${strategy} frames=${fs.frameCount} p50=${fs.frameSummary.p50?.toFixed(1)} p95=${fs.frameSummary.p95?.toFixed(1)} max=${fs.frameSummary.max?.toFixed(1)} long=${fs.longFrames} drawP95=${fs.drawSummary.p95?.toFixed(2)} restore=${run.restoreEvents.map((e) => e.ms.toFixed(1)).join("/") || "-"}`);
            await persist();
          }
        }
        activeGroup.errors = setup.errors.slice();
        activeGroup.status = "done";
        console.log(`  done ${group.id}`);
      } catch (error) {
        activeGroup.status = "error";
        activeGroup.error = String(error && error.stack || error);
        activeGroup.errors = setup.errors.slice();
        console.log(`  ERROR ${group.id}: ${error.message}`);
      }
      await persist();
    }
    await context.close();
  }
} finally {
  await persist().catch(() => {});
  await browser.close().catch(() => {});
  serverProcess.kill();
}
console.log(`wrote ${outPath} (${raw.groups.reduce((sum, group) => sum + (group.runs ? group.runs.length : 0), 0)} runs)`);
