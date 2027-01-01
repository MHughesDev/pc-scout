import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';

const sha = '6b9452114aeb33e5661a331ba942e1d5785361dcef68414e4563aaa9f637367b';
const tiers = Array.from({ length: 11 }, (_, i) => 4 + i * 2);
const startGuard = '2026-08-27';
const dayMs = 86_400_000;
const digest = (s: string) => /^[a-f0-9]{64}$/.test(s);
const iso = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const amount = (n: number) => Number.isSafeInteger(n) && n >= 500 && n <= 50000;
function check(value: unknown, issue: string): asserts value {
  if (!value) throw new Error('Invalid HDDHunt ' + issue);
}
type Tier = [tb: number, price: number, low: number, median: number | null, n: number | null,
  listings: number, label: number, updated: string, curve: number | null];
interface Edition {
  credit: string; url: string; license: string; terms: string; source: string; commit: string; committed: string;
  series: string; labels: [string, string][]; days: { date: string; csv: string; json: string; tiers: Tier[] }[];
}
type Query = { date?: string; tier?: number; offset?: number };
export function readEdition(bytes = readFileSync(new URL('./index-data.json', import.meta.url))): Edition {
  check(bytes.length <= 300_000 && createHash('sha256').update(bytes).digest('hex') === sha, 'release checksum');
  return JSON.parse(bytes.toString('utf8'));
}

export function hddIndex(edition = readEdition()) {
  const { labels, days, ...publication } = edition;
  check(publication.credit === 'HDDHunt' && publication.license === 'CC BY 4.0' &&
    publication.terms === 'https://creativecommons.org/licenses/by/4.0/' && publication.url === 'https://hddhunt.com/' &&
    publication.source === 'https://github.com/AdamDudley/hddhunt-price-index' &&
    /^[0-9a-f]{40}$/.test(publication.commit) && digest(publication.series) && Number.isFinite(Date.parse(publication.committed)),
  'provenance');
  check(days.length === 120 && labels.length === 88 && labels.every(pair => pair.length === 2 && pair.every(s =>
    typeof s === 'string' && !!s.trim() && s.length <= 512 && !/[\x00-\x1f\x7f]/.test(s))), 'release size or labels');
  const missing: string[] = [];
  const seen = new Set<string>();
  const stats = { medians: 0, conflicts: 0, ambiguous: 0, earlierUpdates: 0, repeated: 0, preGuard: 0,
    lowComparisons: 0, medianComparisons: 0 };
  const last = new Map<number, { low: number; median: number | null; flags: string[] }>();
  let priorDate = '';
  const items = days.flatMap(day => {
    const { date, csv, json } = day;
    check(iso(date) && date > priorDate && date <= publication.committed.slice(0, 10) && digest(csv) && digest(json) &&
      day.tiers.length === tiers.length, 'date or tier count');
    const elapsed = priorDate ? (Date.parse(date) - Date.parse(priorDate)) / dayMs : 0;
    check(elapsed <= 366, 'snapshot interval');
    for (let i = 1; i < elapsed; i++) missing.push(new Date(Date.parse(priorDate) + i * dayMs).toISOString().slice(0, 10));
    const gap = elapsed === 1 ? null : priorDate ? 'Missing prior day' : 'First snapshot';
    priorDate = date;
    return day.tiers.map((row, i) => {
      const [tb, price, low, median, n, listings, label, updated, curve] = row;
      check(row.length === 9 && tb === tiers[i] && Number.isSafeInteger(price) && amount(low) &&
        Math.abs(price - low * tb) <= tb / 2 && (curve === null || (amount(curve) && curve !== low)), 'low or capacity');
      check(Number.isSafeInteger(listings) && listings > 0 && (n === null || (Number.isSafeInteger(n) && n >= 0 &&
        n <= listings)) && (median === null ? n === null || n < 3 : n !== null && n >= 3 && amount(median) && median >= low),
      'median or depth');
      check(Number.isInteger(label) && labels[label] && iso(updated.slice(0, 10)) &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{1,6}\+00:00$/.test(updated) &&
        Number.isFinite(Date.parse(updated)) && updated.slice(0, 10) <= date &&
        Date.parse(updated) <= Date.parse(publication.committed), 'label or update');
      const [brand, title] = labels[label]!;
      const flags: string[] = [];
      const signature = JSON.stringify([title, price, updated]);
      if (seen.has(signature)) { stats.repeated++; flags.push('Repeated price and update'); }
      seen.add(signature);
      if (curve !== null) { stats.conflicts++; flags.push('Daily and curve lows differ'); }
      if (date < startGuard) { stats.preGuard++; flags.push('Before capacity screening'); }
      if (updated.slice(0, 10) < date) { stats.earlierUpdates++; flags.push('Earlier listing update'); }
      // Look for other drive sizes, excluding workload ratings such as 550 TB/year.
      const sizes = [...title.matchAll(/\b(\d{1,2})\s*TB\b/gi)].map(m => Number(m[1]));
      if (sizes.some(t => t !== tb)) { stats.ambiguous++; flags.push('Multiple capacity claims'); }
      const prior = last.get(tb);
      const lowHold = gap ?? flags[0] ?? (prior?.flags.length ? 'Prior low flagged' : null);
      const medianHold = gap ?? (median === null || prior?.median == null ? 'Median unavailable' : null);
      const lowChange = !lowHold && prior ? low - prior.low : null;
      const medianChange = !medianHold && median !== null && prior?.median != null ? median - prior.median : null;
      if (median !== null) stats.medians++;
      if (lowChange !== null) stats.lowComparisons++;
      if (medianChange !== null) stats.medianComparisons++;
      last.set(tb, { low, median, flags });
      return { date, tb, price, low, curve, median, n, listings, brand, title, updated, flags,
        lowHold, lowChange, medianHold, medianChange };
    });
  });
  const dates = days.map(d => d.date).reverse();
  const coverage = { ...publication, ...stats, country: 'US', currency: 'USD', unit: 'cents per nominal TB',
    scope: 'Amazon.com · new internal 3.5-inch SATA HDDs', startGuard, tiers, dates, missing, cells: items.length,
    labels: labels.length, distinctPicks: seen.size };
  return ({ date, tier, offset = 0 }: Query) => {
    if (tier && date) return;
    const selected = date ?? dates[0]!;
    if (!dates.includes(selected)) return;
    const rows = tier ? items.filter(r => r.tb === tier).reverse() : items.filter(r => r.date === selected);
    return { coverage, total: rows.length, offset, items: rows.slice(offset, offset + 25) };
  };
}

export function registerHddIndex(app: FastifyInstance) {
  let index: ReturnType<typeof hddIndex> | undefined;
  app.get<{ Querystring: Query }>('/api/market/hdd-index', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, tier: { type: 'integer', enum: tiers },
      offset: { type: 'integer', minimum: 0, maximum: 10_000 },
    } } },
  }, async (request, reply) => {
    if (request.query.tier && request.query.date) return reply.code(400).send({ error: 'Choose a date or a tier' });
    try { index ??= hddIndex(); }
    catch { return reply.code(503).send({ error: 'HDD price index unavailable' }); }
    return index(request.query) ?? reply.code(404).send({ error: 'No such snapshot' });
  });
}
