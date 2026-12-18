// SPDX-License-Identifier: Apache-2.0

/** Preserve inter-stroke gaps and per-sample timing so replay is deterministic. */
export function buildReplayPlan(strokes) {
  const valid = strokes
    .filter((stroke) => stroke && Array.isArray(stroke.samples) && stroke.samples.length > 0)
    .slice()
    .sort((a, b) => (a.startT || 0) - (b.startT || 0));
  if (valid.length === 0) return { items: [], duration: 0 };
  const base = valid[0].startT || 0;
  const items = valid.map((stroke) => {
    const samples = stroke.samples;
    const scheduleStart = (stroke.startT || 0) - base;
    const duration = Math.max(0, samples[samples.length - 1].t || 0);
    return { stroke, scheduleStart, duration, scheduleEnd: scheduleStart + duration };
  });
  return { items, duration: items[items.length - 1].scheduleEnd };
}
