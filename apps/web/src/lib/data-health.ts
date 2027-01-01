import type { DataHealth, ProviderHealth } from '@pc-scout/core';

export const num = (n: number) => n.toLocaleString('en-US');
export const rate = (n: number, total: number) =>
  total ? (100 * n / total).toFixed(1) + '%' : '—';

export function duration(ms: number | null) {
  if (ms == null) return '—';
  if (ms < 60_000) return Math.floor(ms / 1000) + 's';
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + 'm';
  if (ms < 86_400_000) return (ms / 3_600_000).toFixed(1) + 'h';
  return (ms / 86_400_000).toFixed(1) + 'd';
}

/** Gaps between loaded editions only, with no assumption about future publications. */
export function gaps(dates: string[], cadence: number) {
  const times = [...new Set(dates.map(d => Date.parse(d)))].sort((a, b) => a - b);
  const missing: string[] = [];
  const step = cadence * 86_400_000;
  times.forEach((end, i) => {
    if (!i) return;
    const first = times[i - 1]! + step;
    if (first < end) missing.push(new Date(first).toISOString().slice(0, 10) +
      (first + step < end ? ' – ' + new Date(end - step).toISOString().slice(0, 10) : ''));
  });
  return missing;
}

export function sourceAdvice(p?: ProviderHealth) {
  if (!p?.attempts) return 'No instrumented attempts in seven days. Check access and saved schedules.';
  if (p.inconsistent) return 'Counts disagree. Reconcile input stages in Inventory before interpreting rates.';
  if (p.failed) return 'Review the latest failure and credentials in Sources before retrying.';
  if (p.partial || p.capped) return 'Incomplete collection. Inspect page limits and source budgets.';
  if (!p.rows) return 'No rows returned. Check query scope and provider eligibility.';
  if (!p.networkMatches) return 'No complete network match. Review filters, cache and extraction losses.';
  if (!p.verified) return 'Check stock signals, retrieval age and deadlines before comparing offers.';
  return 'Review identity gaps and competing offers before valuation.';
}

export function fieldRows(group: DataHealth['fields'][number]) {
  return Object.entries(group.counts).sort(([a, n], [b, m]) => n - m || a.localeCompare(b));
}
