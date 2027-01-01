import type { FastifyInstance } from 'fastify';
import { archiveVersion } from '../refresh.mjs';
import { categories, page, type Evidence } from './release.js';
import { identifiers } from './identifiers.js';
import { loadStorage, storageFolder } from './store.js';

type Query = { category?: string; seller?: string; q?: string; date?: string; gb?: number; offset?: number };
const key = (row: Evidence) => JSON.stringify([row.category, row.name, row.gb, row.seller]);
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x').replace(/(\d)\s*x\s*(?=\d)/g, '$1x');

function index(folder: string | null) {
  const { meta, rows, ...stats } = loadStorage(folder);
  const series = new Map<string, Evidence[]>();
  const days = new Map<string, Evidence[]>();
  for (const row of rows) {
    const id = key(row);
    if (!series.has(id)) series.set(id, []);
    series.get(id)!.push(row);
    if (!days.has(row.date)) days.set(row.date, []);
    days.get(row.date)!.push(row);
  }
  for (const group of series.values()) group.sort((a, b) => b.date.localeCompare(a.date));
  const coverage = {
    ...stats, ...meta, observations: rows.length, labels: series.size, source: page,
    license: 'CC BY 4.0', currency: 'USD', includesListedShipping: true, includesTax: false,
    sellers: [...new Set(rows.map(r => r.seller))].sort(), categories,
    capacities: [...new Set(rows.map(r => r.gb))].sort((a, b) => a - b),
  };
  return (query: Query) => {
    const date = query.date ?? meta.through;
    const terms = fold(query.q ?? '').split(/\s+/).filter(Boolean);
    if (!stats.dates.includes(date)) return;
    const samples = days.get(date) ?? [];
    let scoped: ReturnType<typeof identifiers>, identifierWarning = false;
    try { scoped = identifiers(folder, date, samples); }
    catch { identifierWarning = true; }
    const matches = samples.filter(row =>
      (!query.category || query.category === row.category) && (!query.seller || query.seller === row.seller) &&
      (!query.gb || query.gb === row.gb) && terms.every(t => fold(row.name).includes(t) || scoped?.byRow.get(row)?.token.toLowerCase() === t)
    ).sort((a, b) => a.cents - b.cents || a.name.localeCompare(b.name) || a.seller.localeCompare(b.seller));
    const offset = query.offset ?? 0;
    const items = matches.slice(offset, offset + 25).map(row => {
      const prior = series.get(key(row))!.filter(r => r.date <= date);
      return { ...row, identifier: scoped?.byRow.get(row), moreHistory: Math.max(0, prior.length - 90),
        history: prior.slice(0, 90).map(({ date, cents }) => ({ date, cents })) };
    });
    return { coverage, date, items, total: matches.length, identifiers: scoped?.coverage, identifierWarning };
  };
}

export function registerStorage(app: FastifyInstance, folder: string | null) {
  let search: ReturnType<typeof index> | undefined;
  let version: string | undefined;
  app.get<{ Querystring: Query }>('/api/market/storage', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      category: { type: 'string', enum: categories }, seller: { type: 'string', maxLength: 80 },
      q: { type: 'string', maxLength: 120 }, gb: { type: 'integer', minimum: 1, maximum: 999999 },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      offset: { type: 'integer', minimum: 0, maximum: 100000 },
    } } },
  }, async (request, reply) => {
    let unavailable = false;
    try {
      const current = archiveVersion(folder);
      if (!search || version !== current) {
        search = index(folder);
        version = current;
      }
    } catch {
      search ??= index(null);
      unavailable = true;
    }
    const result = search(request.query);
    return result ? { ...result, unavailable } : reply.code(404).send({ error: 'No such snapshot' });
  });
}

export { storageFolder };
