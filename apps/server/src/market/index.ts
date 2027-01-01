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
type Entry = { row: Row; release: Week };
const fold = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x');
const day = (week: Week, offset: number) => new Date(Date.parse(week.from) + offset * 86400000).toISOString().slice(0, 10);

function daily({ release, row }: Entry) {
  return row[9].map(([cents, i, retailers], n) => ({
    date: day(release, n), cents, store: i === null ? null : release.stores[i]!, retailers,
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
  let observations = 0;
  for (const release of weeks) {
    for (const row of release.rows) {
      const entry = { row, release };
      const prior = products.get(row[0]) ?? [];
      prior.push(entry);
      products.set(row[0], prior);
      entries.push(entry);
      observations += row[9].filter(point => point[0] !== null).length;
    }
  }
  const latest = weeks.at(-1)!;
  const coverage = {
    products: products.size, observations, from: weeks[0]!.from, through: latest.to, ignored, retention,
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
      const search = fold([row[2], row[3], row[4], row[5]].join(' '));
      if (!terms.every(t => search.includes(t))) continue;
      const history = products.get(row[0])!;
      const prior = history.find(x => x.release.to === day(release, -1) && x.row[1] === row[1] &&
        x.row[4] === row[4] && x.row[5] === row[5] && x.row[3] === row[3]);
      // The newer release corrects earlier listing matches. Keep archived
      // daily lows intact but use the revised baseline for comparisons.
      const prev = prior ? row[10] : null;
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
    const series = rows.filter(e => e.release.week <= end.release.week && e.row[1] === end.row[1] &&
      e.row[3] === end.row[3] && e.row[4] === end.row[4] && e.row[5] === end.row[5]);
    return { product: signpost(end), weeks: series.map(e => ({
      week: e.release.week, source: signpost(e).source, days: daily(e),
    })).reverse() };
  }
  return { list, history };
}

export function registerMarket(app: FastifyInstance, folder?: string | null) {
  registerRegional(app);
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
