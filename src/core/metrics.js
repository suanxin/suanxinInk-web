// SPDX-License-Identifier: Apache-2.0

/** Fixed-capacity ring buffer so instrumentation does not grow without bound. */
export class MetricBuffer {
  constructor(capacity = 20000) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.data = new Float64Array(this.capacity);
    this.size = 0;
    this.next = 0;
    this.total = 0;
    this.sum = 0;
  }

  add(value) {
    if (!Number.isFinite(value)) return;
    if (this.size < this.capacity) {
      this.size += 1;
    } else {
      this.sum -= this.data[this.next];
    }
    this.data[this.next] = value;
    this.sum += value;
    this.next = (this.next + 1) % this.capacity;
    this.total += 1;
  }

  clear() {
    this.size = 0;
    this.next = 0;
    this.total = 0;
    this.sum = 0;
    this.data.fill(0);
  }

  toArray() {
    if (this.size === 0) return [];
    if (this.size < this.capacity) return Array.from(this.data.subarray(0, this.size));
    return [...this.data.subarray(this.next), ...this.data.subarray(0, this.next)];
  }

  /** Newest values first, used by the live dashboard without sorting the full buffer. */
  recent(limit) {
    const count = Math.min(this.size, Math.max(0, Math.floor(limit)));
    const result = new Array(count);
    if (count === 0) return result;
    let index = (this.next - count + this.capacity) % this.capacity;
    for (let offset = 0; offset < count; offset++) {
      result[offset] = this.data[index];
      index = (index + 1) % this.capacity;
    }
    return result;
  }

  summary() {
    const values = this.toArray();
    return { ...summarize(values), total: this.total };
  }
}

export function quantile(sorted, fraction) {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function summarize(values) {
  if (values.length === 0) {
    return { count: 0, min: null, max: null, mean: null, p50: null, p95: null, p99: null };
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  let sum = 0;
  for (const value of sorted) sum += value;
  return {
    count: sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: sum / sorted.length,
    p50: quantile(sorted, 0.50),
    p95: quantile(sorted, 0.95),
    p99: quantile(sorted, 0.99)
  };
}

export function histogram(values, binCount = 20) {
  if (!values || values.length === 0) return { min: null, max: null, counts: [] };
  const bins = Math.max(1, Math.floor(binCount));
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const originalMax = max;
  if (max === min) max = min + 1;
  const counts = new Array(bins).fill(0);
  for (const value of values) {
    const index = Math.min(bins - 1, Math.max(0, Math.floor(((value - min) / (max - min)) * bins)));
    counts[index] += 1;
  }
  return { min, max: originalMax, counts };
}

export const METRIC_NAMES = [
  "frameAll",
  "frameActive",
  "frameIdle",
  "inputQueue",
  "inputProcessing",
  "geometry",
  "composite",
  "drawActive",
  "staticRebuild",
  "staticAppend"
];

export function createMetrics(capacity = 20000) {
  return Object.fromEntries(METRIC_NAMES.map((name) => [name, new MetricBuffer(capacity)]));
}

export function summarizeMetrics(metrics) {
  return Object.fromEntries(METRIC_NAMES.map((name) => [name, metrics[name].summary()]));
}

export function metricSeries(metrics) {
  return Object.fromEntries(METRIC_NAMES.map((name) => [name, metrics[name].toArray()]));
}

export function resetMetrics(metrics) {
  for (const name of METRIC_NAMES) metrics[name].clear();
}
