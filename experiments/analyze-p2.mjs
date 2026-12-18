// SPDX-License-Identifier: Apache-2.0
// Reads a raw P2 run JSON and writes a compact per-run CSV/JSON summary.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = path.resolve(root, process.argv[2] || "experiments/results/p2-raw-full.json");
const base = input.replace(/p2-raw-/, "p2-summary-").replace(/\.json$/, "");
const raw = JSON.parse(fs.readFileSync(input, "utf8"));
const median = (values) => { const a = values.filter((v) => Number.isFinite(v)).sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };
const round = (value, digits = 3) => value == null ? null : Number(value.toFixed(digits));
const rows = [];
const aggregates = [];
function runRow(group, run) {
  const f = run.frameSummary;
  const s = run.strategyStats || {};
  const restore = run.restoreEvents || [];
  const post = run.postRestoreFrames || [];
  return {
    group: group.id, scenario: group.scenario, distribution: group.scene.distribution, count: group.scene.count, strategy: run.strategy, repeat: run.repeat,
    dpr: run.dpr, frameCount: f.frameCount, durationMs: round(f.durationMs), p50: round(f.frameSummary.p50), p95: round(f.frameSummary.p95), p99: round(f.frameSummary.p99), max: round(f.frameSummary.max), mean: round(f.frameSummary.mean),
    longFrames: f.longFrames, longRatio: round(f.longFrameRatio, 5), longRuns: f.longRuns, maxConsecutiveLong: f.maxConsecutiveLongFrames, visibleStallFrames: f.visibleStallFrames, backgroundPauseFrames: f.backgroundPauseFrames, maxBackgroundPauseMs: round(f.maxBackgroundPauseMs),
    drawP50: round(f.drawSummary.p50), drawP95: round(f.drawSummary.p95), drawP99: round(f.drawSummary.p99), drawMax: round(f.drawSummary.max),
    inputP95: round(f.inputWorkSummary.p95), geometryP95: round(f.geometrySummary.p95), telemetryP95: round(f.telemetrySummary.p95),
    restoreCount: restore.length, restoreMaxMs: round(Math.max(0, ...restore.map((e) => e.ms || 0))), restoreRebuilt: restore.filter((e) => e.rebuilt).length,
    postRestoreMaxMs: round(post.length ? Math.max(...post.map((e) => e.dt)) : null),
    previewFrames: s.previewFrames ?? null, fullRebuilds: s.fullRebuilds ?? null, panReuses: s.panReuses ?? null, fullRestores: s.fullRestores ?? null, tilesCreated: s.tilesCreated ?? null, tileCount: s.tileCount ?? null, evictions: s.evictions ?? null, cacheMB: round((s.cacheBytesEstimate || 0) / 1048576, 2), cacheOverCap: s.cacheOverCap ?? null,
    visibleStart: run.visible?.start ?? null, visibleEnd: run.visible?.end ?? null, samplesFed: run.input?.samplesFed ?? null, strokesCompleted: run.input?.strokesCompleted ?? null, warmupFirstMs: round(run.warmupDraws?.[0]), postRestoreRenderMs: round(run.postRestoreRenderMs), wallMs: run.wallMs ?? null,
    usedHeapMB: round(run.memoryAfter?.usedJSHeapSize / 1048576, 2), loafCount: run.loafEntries?.length ?? 0, longTaskCount: run.longTaskEntries?.length ?? 0
  };
}
for (const group of raw.groups || []) {
  if (!group.runs) continue;
  for (const run of group.runs) rows.push(runRow(group, run));
  const byStrategy = new Map();
  for (const run of group.runs) {
    if (!byStrategy.has(run.strategy)) byStrategy.set(run.strategy, []);
    byStrategy.get(run.strategy).push(runRow(group, run));
  }
  for (const [strategy, list] of byStrategy) {
    const field = (name) => median(list.map((row) => row[name]));
    aggregates.push({
      group: group.id, scenario: group.scenario, distribution: group.scene.distribution, count: group.scene.count, strategy, runs: list.length,
      p50: field("p50"), p95: field("p95"), p99: field("p99"), max: field("max"), longFrames: field("longFrames"), longRuns: field("longRuns"), maxConsecutiveLong: field("maxConsecutiveLong"), visibleStallFrames: field("visibleStallFrames"),
      drawP95: field("drawP95"), inputP95: field("inputP95"), geometryP95: field("geometryP95"), telemetryP95: field("telemetryP95"), restoreMaxMs: field("restoreMaxMs"), postRestoreMaxMs: field("postRestoreMaxMs"), previewFrames: field("previewFrames"), fullRebuilds: field("fullRebuilds"), panReuses: field("panReuses"), tileCount: field("tileCount"), evictions: field("evictions"), cacheMB: field("cacheMB"), visibleStart: field("visibleStart"), visibleEnd: field("visibleEnd"), samplesFed: field("samplesFed"), wallMs: field("wallMs"), usedHeapMB: field("usedHeapMB")
    });
  }
}
const summary = { schema: "suanxin-ink-p2-summary@1", source: path.basename(input), generatedAt: new Date().toISOString(), environment: raw.environment, rows, aggregates };
fs.writeFileSync(base + ".json", JSON.stringify(summary));
const columns = Object.keys(rows[0] || {});
const escape = (value) => value == null ? "" : (typeof value === "string" && /[,\"\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : String(value));
fs.writeFileSync(base + ".csv", [columns.join(","), ...rows.map((row) => columns.map((column) => escape(row[column])).join(","))].join("\n"));
console.log(`wrote ${base}.json and ${base}.csv (${rows.length} runs, ${aggregates.length} aggregates)`);
for (const group of [...new Set(aggregates.map((a) => a.group))]) {
  const list = aggregates.filter((a) => a.group === group);
  console.log(group + " :: " + list.map((a) => `${a.strategy} p95=${a.p95} long=${a.longFrames} drawP95=${a.drawP95} restore=${a.restoreMaxMs}/${a.postRestoreMaxMs}`).join(" | "));
}
