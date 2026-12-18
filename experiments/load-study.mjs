// SPDX-License-Identifier: Apache-2.0
// Measures synchronous vs chunked history generation and first full-quality paint.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outPath = path.resolve(root, process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "experiments/results/p2-load-study.json");
async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, "playwright", "playwright-core"].filter(Boolean);
  try {
    const globalRoot = process.platform === "win32"
      ? execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm root -g"], { encoding: "utf8", timeout: 15000, windowsHide: true, cwd: process.env.SystemRoot || "C:\\Windows" }).trim()
      : execFileSync("npm", ["root", "-g"], { encoding: "utf8", timeout: 15000 }).trim();
    candidates.push(path.join(globalRoot, "playwright", "index.js"), path.join(globalRoot, "playwright-core", "index.js"));
  } catch (error) {}
  for (const candidate of candidates) {
    try { const module = candidate.startsWith("playwright") ? await import(candidate) : await import(pathToFileURL(candidate).href); const playwright = module.default?.chromium ? module.default : module; if (playwright.chromium) return playwright; } catch (error) {}
  }
  throw new Error("Playwright not found");
}
function findChrome() {
  for (const candidate of [process.env.CHROME_PATH, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"].filter(Boolean)) if (fs.existsSync(candidate)) return candidate;
  throw new Error("Chrome not found");
}
const getFreePort = () => new Promise((resolve, reject) => { const server = net.createServer(); server.once("error", reject); server.listen(0, "127.0.0.1", () => { const port = server.address().port; server.close(() => resolve(port)); }); });
async function waitForUrl(url) { for (let i = 0; i < 150; i++) { try { const r = await fetch(url); if (r.ok) return; } catch (error) {} await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error("server failed"); }

const playwright = await loadPlaywright();
const port = await getFreePort();
const serverProcess = spawn(process.execPath, [path.join(root, "scripts", "serve.mjs")], { env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" }, stdio: "ignore", windowsHide: true });
const baseUrl = `http://127.0.0.1:${port}`;
await waitForUrl(baseUrl + "/p2.html");
const browser = await playwright.chromium.launch({ executablePath: findChrome(), headless: true, args: ["--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--disable-background-timer-throttling"] });
const context = await browser.newContext({ viewport: { width: 1920, height: 945 }, deviceScaleFactor: 1 });
const page = await context.newPage(); page.setDefaultTimeout(180000);
await page.goto(baseUrl + "/p2.html", { waitUntil: "networkidle" });
await page.waitForFunction(() => window.P2Lab && window.P2Lab.isInitialized());
const environment = await page.evaluate(() => window.P2Lab.getEnvironment());
const refresh = await page.evaluate(() => window.P2Lab.calibrateRefresh(30));
const specs = [
  { count: 1000, distribution: "dense" },
  { count: 5000, distribution: "dense" },
  { count: 20000, distribution: "dense" },
  { count: 50000, distribution: "dense" },
  { count: 100000, distribution: "broad" }
];
const raw = { schema: "suanxin-ink-p2-load@1", generatedAt: new Date().toISOString(), environment, refresh, results: [] };
for (const spec of specs) {
  for (const mode of [
    { name: "sync" },
    { name: "chunk-250", chunkSize: 250 },
    { name: "chunk-1000", chunkSize: 1000 }
  ]) {
    for (const strategy of ["A", "B", "C"]) {
      const testPage = await context.newPage(); testPage.setDefaultTimeout(180000);
      await testPage.goto(baseUrl + "/p2.html", { waitUntil: "networkidle" });
      await testPage.waitForFunction(() => window.P2Lab && window.P2Lab.isInitialized());
      const memoryBefore = await testPage.evaluate(() => performance.memory ? { usedJSHeapSize: performance.memory.usedJSHeapSize, totalJSHeapSize: performance.memory.totalJSHeapSize } : null);
      const startedAt = Date.now();
      let prepared;
      if (mode.name === "sync") prepared = await testPage.evaluate((spec) => window.P2Lab.prepareScene(spec), spec);
      else prepared = await testPage.evaluate(({ spec, chunkSize }) => window.P2Lab.prepareSceneChunked(spec, { chunkSize }), { spec, chunkSize: mode.chunkSize });
      const firstPaint = await testPage.evaluate((strategy) => window.P2Lab.measureFirstPaint(strategy), strategy);
      const row = { spec, mode: mode.name, chunkSize: mode.chunkSize || null, strategy, memoryBefore, prepared, firstPaint, wallMs: Date.now() - startedAt };
      raw.results.push(row);
      console.log(JSON.stringify({ count: spec.count, dist: spec.distribution, mode: mode.name, strategy, gen: +prepared.generationMs.toFixed(1), maxBlock: +prepared.maxBlockMs.toFixed(1), total: +prepared.totalPrepareMs.toFixed(1), paint: +firstPaint.totalFromConstructMs.toFixed(1), memMB: prepared.memoryAfter ? +(prepared.memoryAfter.usedJSHeapSize / 1048576).toFixed(1) : null }));
      await testPage.close();
      await fsp.mkdir(path.dirname(outPath), { recursive: true });
      await fsp.writeFile(outPath, JSON.stringify(raw));
    }
  }
}
await browser.close(); serverProcess.kill();
console.log("wrote " + outPath);