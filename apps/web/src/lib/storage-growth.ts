import type { DataHealth } from '@pc-scout/core';

export function storageGrowth(series: DataHealth['footprint']['series'], range: number) {
  const start = Math.max(0, series.days.length - range);
  const rows = series.days.slice(start).map((bytes, i) => ({
    date: new Date(series.firstMs + (start + i) * 86_400_000).toISOString().slice(0, 10), bytes,
  }));
  const samples = rows.filter(r => r.bytes !== null);
  const first = samples[0], last = samples.at(-1);
  return { rows, first, last, missing: rows.length - samples.length,
    delta: samples.length > 1 ? last!.bytes! - first!.bytes! : null,
    peak: Math.max(1, ...samples.map(r => r.bytes!)) };
}
