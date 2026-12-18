// SPDX-License-Identifier: Apache-2.0

import { P2 } from "../src/p2/config.js";

const SEED = P2.sceneSeed;

function group(id, distribution, count, scenario, options = {}) {
  return { id, scene: { distribution, count, seed: SEED }, scenario, ...options };
}

export function buildGroups(mode = "full") {
  if (mode === "smoke") {
    return [
      group("smoke-write-0", "dense", 0, "write-sustained", { repeats: 1 }),
      group("smoke-write-1000", "dense", 1000, "write-sustained", { repeats: 1 }),
      group("smoke-pan-5000", "broad", 5000, "pan-horizontal", { durationMs: 2000, repeats: 1 }),
      group("smoke-zoom-5000", "dense", 5000, "zoom", { durationMs: 2000, repeats: 1 }),
      group("smoke-write-after-1000", "dense", 1000, "write-after-viewport", { repeats: 1 })
    ];
  }
  if (mode === "heavy") {
    return [
      group("pan-broad-100000", "broad", 100000, "pan-horizontal", { durationMs: 4000, repeats: 1 })
    ];
  }
  const groups = [
    group("write-dense-0", "dense", 0, "write-sustained", { repeats: 1 }),
    group("write-dense-1000", "dense", 1000, "write-sustained", { repeats: 2 }),
    group("write-dense-5000", "dense", 5000, "write-sustained", { repeats: 2, quality: true, previewQuality: true, artifacts: true }),
    group("write-dense-20000", "dense", 20000, "write-sustained", { repeats: 2 }),
    group("write-dense-50000", "dense", 50000, "write-sustained", { repeats: 1 }),
    group("pan-broad-5000", "broad", 5000, "pan-horizontal", { durationMs: 4000, repeats: 2 }),
    group("pan-broad-20000", "broad", 20000, "pan-horizontal", { durationMs: 4000, repeats: 1, quality: true }),
    group("pan-broad-50000", "broad", 50000, "pan-horizontal", { durationMs: 4000, repeats: 1 }),
    group("pan-vertical-broad-20000", "broad", 20000, "pan-vertical", { durationMs: 4000, repeats: 1 }),
    group("pan-diagonal-broad-20000", "broad", 20000, "pan-diagonal", { durationMs: 4000, repeats: 1 }),
    group("zoom-dense-5000", "dense", 5000, "zoom", { durationMs: 4000, repeats: 2 }),
    group("zoom-dense-20000", "dense", 20000, "zoom", { durationMs: 4000, repeats: 1 }),
    group("panzoom-broad-20000", "broad", 20000, "pan-zoom", { durationMs: 4000, repeats: 1 }),
    group("jump-broad-20000", "broad", 20000, "jump", { durationMs: 4000, repeats: 1 }),
    group("write-after-dense-1000", "dense", 1000, "write-after-viewport", { repeats: 1 }),
    group("write-after-dense-5000", "dense", 5000, "write-after-viewport", { repeats: 1 }),
    group("write-short-dense-5000", "dense", 5000, "write-short", { repeats: 1 }),
    group("write-long-dense-5000", "dense", 5000, "write-long", { repeats: 1 }),
    group("localized-write-20000", "localized", 20000, "write-sustained", { repeats: 1 }),
    group("long-run-broad-5000", "broad", 5000, "long-run", { durationMs: 16000, repeats: 1 }),
    group("dpr2-write-dense-5000", "dense", 5000, "write-sustained", { repeats: 1, dpr: 2 })
  ];
  return groups;
}

export function groupForId(id) {
  return [...buildGroups("full"), ...buildGroups("smoke"), ...buildGroups("heavy")].find((item) => item.id === id);
}
