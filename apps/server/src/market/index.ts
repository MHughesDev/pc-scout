import { registerHistories } from './histories/routes.js';
import { registerDaily } from './daily.js';
import { registerStorage, storageFolder } from './storage/routes.js';
import { registerRegional } from './regional/routes.js';
import { registerCatalog } from './catalog/routes.js';
import { catalogFolder } from './catalog/store.js';
import type { FastifyInstance } from 'fastify';
import { AutomaticMarket, automaticEnabled } from './automatic.js';
import { scheduleStore } from './schedule.js';
import { directory, archiveVersion, loadWeeks, type Row, type Week } from './refresh.mjs';

export const groups = ['cpu', 'gpu', 'ram', 'mobo', 'ssd', 'hdd', 'psu', 'case'] as const;
export interface MarketQuery {
  q?: string;
  category?: string;
  store?: string;
  maxCents?: number;
  week?: string;
  order?: 'price' | 'drop' | 'name';
  offset?: number;
}
type CloseKind = 'unreported' | 'withheld' | 'priorOnly' | 'confirmed' | 'corrected';
type Entry = { row: Row; release: Week; close: CloseKind };
const comparable = (a: Row, b: Row) => a[0] === b[0] && a[1] === b[1] &&
  a[3] === b[3] && a[4] === b[4] && a[5] === b[5];
const fold = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x');
const day = (week: Week, offset: number) => new Date(Date.parse(week.from) + offset * 86400000).toISOString().slice(0, 10);

// A gap can hide a revision. Check even the last non-adjacent release before
// exposing publisher-supplied prior closes. Only adjacent pairs enter ranking.
function classify(row: Row, release: Week, prior: Entry | undefined): CloseKind {
  if (row[10] === null) return 'unreported';
  if (prior && !comparable(prior.row, row)) return 'withheld';
  if (!prior || prior.release.to !== day(release, -1)) return 'priorOnly';
  return prior.row[9][6]![0] === row[10] ? 'confirmed' : 'corrected';
}

function daily({ release, row }: Entry) {
  return row[9].map(([cents, i, retailers], n) => ({
    date: day(release, n), shops: release.depth?.[row[0]]?.shops[n] ?? null, cents, store: i === null ? null : release.stores[i]!, retailers,
  }));
}
function signpost({ row, release }: Entry) {
  const feed = release.feeds[row[6]]!;
  return {
    id: row[0], category: row[1], name: row[2], maker: row[3], mpn: row[4], upc: row[5], url: row[7],
    week: release.week, end: release.to, generated: feed.generated,
    source: 'https://github.com/pricify-ai/pc-hardware-prices/blob/' + release.revision +
      '/data/' + release.week.replace('-', '/') + '/json/' + feed.site + '.json',
  };
}

/** Independent from the live ledger. Products can disappear from the top 100,
 * and an unknown price on Sunday never inherits another day's low. */
export function createMarket(folder?: string | null) {
  const { weeks, ignored, retention } = loadWeeks(folder);
  const products = new Map<number, Entry[]>();
  const entries: Entry[] = [];
  const closes = { unreported: 0, withheld: 0, priorOnly: 0, confirmed: 0, corrected: 0 };
  let observations = 0, shopCounts = 0, physicalShopCounts = 0;
  for (const release of weeks) {
    for (const row of release.rows) {
      const prior = products.get(row[0]) ?? [];
      const close = classify(row, release, prior.at(-1));
      closes[close]++;
      const entry = { row, release, close };
      const shopDays = release.depth?.[row[0]]?.shops.filter(n => n !== null).length ?? 0;
      shopCounts += shopDays;
      if (release.week >= '2026-W50') physicalShopCounts += shopDays;
      prior.push(entry);
      products.set(row[0], prior);
      entries.push(entry);
      observations += row[9].filter(point => point[0] !== null).length;
    }
  }
  const latest = weeks.at(-1)!;
  const coverage = {
    products: products.size, observations, closes, shopCounts, physicalShopCounts,
    from: weeks[0]!.from, through: latest.to, ignored, retention,
    weeks: weeks.map(w => ({ week: w.week, through: w.to, products: w.rows.length })).reverse(),
    stores: [...new Set(weeks.flatMap(w => w.stores))].sort(),
  };
  const lastEntries = [...products.values()].map(series => series.at(-1)!);
  const list = (query: MarketQuery = {}) => {
    const terms = fold(query.q ?? '').split(/\s+/).filter(Boolean);
    const pool = query.week === 'all' ? lastEntries : entries.filter(e => e.release.week === (query.week ?? latest.week));
    const results = [];
    for (const e of pool) {
      const { row, release } = e;
      if (query.category && query.category !== row[1]) continue;
      const [cents, i, retailers] = row[9][6]!;
      const store = i === null ? null : release.stores[i]!;
      if (query.store && store !== query.store) continue;
      if (query.maxCents !== undefined && (cents === null || cents > query.maxCents)) continue;
      const search = fold([row[2], row[3], row[4], row[5], release.depth?.[row[0]]?.model].join(' '));
      if (!terms.every(t => search.includes(t))) continue;
      const prev = e.close === 'confirmed' || e.close === 'corrected' ? row[10] : null;
      const delta = prev != null && cents !== null ? cents - prev : null;
      if (query.order === 'drop' && (delta === null || delta >= 0)) continue;
      results.push({ ...signpost(e), cents, store, retailers, medianUSD: row[8], delta, previousCents: prev,
        trend: row[9].map(point => point[0]) });
    }
    results.sort((a, b) => {
      if (query.order === 'drop') return a.delta! - b.delta! || a.id - b.id;
      if (query.order === 'price') return (a.cents ?? Infinity) - (b.cents ?? Infinity) || a.id - b.id;
      return a.name.localeCompare(b.name) || a.id - b.id;
    });
    const offset = query.offset ?? 0;
    return { coverage, total: results.length, items: results.slice(offset, offset + 25) };
  };
  function history(id: number, through?: string) {
    const rows = products.get(id);
    if (!rows) return;
    const end = through ? rows.find(e => e.release.week === through) : rows.at(-1);
    if (!end) return;
    // New source identifiers or part revisions start a separate comparison.
    const series = rows.filter(e => e.release.week <= end.release.week && comparable(e.row, end.row));
    return { product: signpost(end), weeks: series.map(e => {
      const depth = e.release.depth?.[e.row[0]];
      return {
        week: e.release.week, source: signpost(e).source, generated: signpost(e).generated, days: daily(e),
        shopBasis: e.release.week < '2026-W50' ? 'includes-shipping' : 'physical',
        model: depth?.model ?? null, launchCents: depth?.launchCents ?? null, listCents: depth?.listCents ?? null,
        low30: depth?.low30 ?? null, high30: depth?.high30 ?? null, stocked30: depth?.stocked30 ?? null,
        daysAtClose: depth?.daysAtClose ?? null,
        prior: { kind: e.close, date: day(e.release, -1), cents: e.close === 'withheld' ? null : e.row[10] },
      };
    }).reverse() };
  }
  return { list, history };
}

export function registerMarket(app: FastifyInstance, folder?: string | null) {
  registerRegional(app);
  registerHistories(app, folder);
  registerDaily(app, folder);
  registerStorage(app, folder === null ? null : storageFolder(folder));
  registerCatalog(app, folder === null ? null : catalogFolder(folder));
  const enabled = folder !== null && automaticEnabled();
  let updater: AutomaticMarket | undefined;
  if (enabled) {
    app.addHook('onReady', async () => {
      try {
        const target = folder ?? directory();
        updater = new AutomaticMarket(scheduleStore(target), target);
        updater.start();
      } catch {
        app.log.warn('Automatic market updates unavailable. Check the local update directory and restart.');
      }
    });
    app.addHook('onClose', async () => { await updater?.close(); });
  }
  const updates = () => {
    if (!enabled) return { state: 'off' };
    try { return updater?.status() ?? { state: 'unavailable' }; }
    catch { return { state: 'unavailable' }; }
  };
  let book: ReturnType<typeof createMarket> | undefined;
  let version: string | undefined;
  const market = () => {
    try {
      const current = archiveVersion(folder);
      if (!book || version !== current) {
        book = createMarket(folder);
        version = current;
      }
      return book;
    } catch (error) {
      if (!book) throw error;
      app.log.warn('Could not reload market archive. Serving the last validated prices.');
      return book;
    }
  };
  const week = { type: 'string', pattern: '^([0-9]{4}-W[0-9]{2})$' };
  app.get<{ Querystring: MarketQuery }>('/api/market', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 120 }, store: { type: 'string', maxLength: 100 },
      category: { type: 'string', enum: groups }, order: { type: 'string', enum: ['price', 'name', 'drop'] },
      maxCents: { type: 'integer', minimum: 0, maximum: 1_000_000_000 },
      offset: { type: 'integer', minimum: 0, maximum: 100_000 },
      week: { type: 'string', pattern: '^(all|[0-9]{4}-W[0-9]{2})$' },
    } } },
  }, async req => ({ ...market().list(req.query), updates: updates() }));
  app.get<{ Params: { id: number }; Querystring: { week?: string } }>('/api/market/:id', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } } },
      querystring: { type: 'object', properties: { week }, additionalProperties: false },
    },
  }, async (req, reply) => market().history(req.params.id, req.query.week) ??
    reply.code(404).send({ error: 'No price record for this period' }));
}
