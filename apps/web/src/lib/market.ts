export interface PriceRow {
  id: number; name: string; category: string; maker: string; mpn: string | null; upc: string | null;
  week: string; end: string; cents: number | null; medianUSD: number | null; delta: number | null; previousCents: number | null;
  source: string; url: string; trend: (number | null)[]; store: string | null; retailers: number;
}
export type ReleaseStatus = { state: 'off' } | { state: 'unavailable' } | {
  state: 'waiting' | 'running' | 'current' | 'updated' | 'failed' | 'interrupted';
  attempted: number | null; succeeded: number | null; next: number;
  installed: number; remaining: number | null; failures: number;
  cached?: boolean; retryAfter?: number | null;
};

export function releaseLabel(status?: ReleaseStatus) {
  if (!status || status.state === 'off') return '';
  if (status.state === 'unavailable') return 'Automatic updates unavailable. Check the local update directory.';
  const pending = status.remaining ? ' · ' + status.remaining + ' weeks pending' : '';
  const result = {
    waiting: 'Waiting for first release check',
    running: 'Checking published prices',
    current: 'No missing releases in the update window',
    updated: 'Installed ' + status.installed + (status.installed === 1 ? ' release' : ' releases'),
    failed: 'Release check failed. Validated prices remain available',
    interrupted: 'Release check interrupted',
  }[status.state];
  const cached = status.cached ? ' · Cache detected, verification unchanged' : '';
  const pause = status.retryAfter ? ' · Publisher pause until ' + new Date(status.retryAfter).toLocaleString() : '';
  const success = status.succeeded ? ' · Last successful check ' + new Date(status.succeeded).toLocaleString() : '';
  const next = status.next && status.state !== 'running' ? ' · Next check ' + new Date(status.next).toLocaleString() : '';
  return result + cached + pending + success + pause + next;
}

export interface MarketPage {
  updates?: ReleaseStatus;
  total: number; items: PriceRow[]; coverage: {
    products: number; observations: number; closes: { priorOnly: number; corrected: number; withheld: number }; from: string; through: string; ignored: number;
    retention: { loaded: number; omitted: number; limit: number };
    weeks: { week: string; through: string; products: number }[]; stores: string[];
  };
}
export interface PriceHistory {
  weeks: {
    week: string; source: string; generated: string; shopBasis: 'includes-shipping' | 'physical';
    model: string | null; launchCents: number | null; listCents: number | null;
    low30: number | null; high30: number | null; stocked30: number | null; daysAtClose: number | null;
    prior: { kind: 'unreported' | 'withheld' | 'priorOnly' | 'confirmed' | 'corrected'; date: string; cents: number | null };
    days: { date: string; cents: number | null; store: string | null; retailers: number; shops: number | null }[];
  }[];
}
export const categories = {
  ram: 'Memory', cpu: 'Processors', gpu: 'Graphics cards', mobo: 'Motherboards',
  ssd: 'SSDs', hdd: 'Hard drives', psu: 'Power supplies', case: 'Cases',
};
export const initialFilters = { q: '', category: '', order: 'price', week: '', store: '', max: '' };
export function marketUrl(filters: typeof initialFilters, offset: number) {
  const p = new URLSearchParams({ offset: String(offset) });
  for (const key of ['q', 'category', 'order', 'week', 'store'] as const) {
    if (filters[key].trim()) p.set(key, filters[key].trim());
  }
  if (filters.max !== '') p.set('maxCents', String(Math.round(Number(filters.max) * 100)));
  return '/api/market?' + p;
}
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const price = (cents: number | null) => cents === null ? 'Unknown' : usd.format(cents / 100);
export const dateLabel = (date: string) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US',
  { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

/** Split lines at missing observations. Never interpolate an unknown price. */
export function segments(values: (number | null)[]) {
  const measured = values.filter((v): v is number => v !== null);
  const min = Math.min(...measured), max = Math.max(...measured);
  const lines: { x: number; y: number }[][] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    if (!i || values[i - 1] === null) lines.push([]);
    lines.at(-1)!.push({ x: 3 + i * 94 / Math.max(1, values.length - 1),
      y: max === min ? 14 : 25 - 22 * (v - min) / (max - min) });
  });
  return lines;
}
