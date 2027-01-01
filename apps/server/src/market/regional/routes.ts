import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';

type Category = 'ram' | 'ssd' | 'hdd';
type Query = { category?: Category; date?: string; zip?: string; q?: string; offset?: number; order?: 'low' | 'recent' };
type Point = [day: number, cents: number, individual: number, storage: number];
type Row = [title: string, capacity: [number, 'GB' | 'TB'] | null, points: Point[]];
type Publication = { repo: string; revision: string; file: string; published: string; rows: number; license: string };
const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file + '.json', import.meta.url), 'utf8'));
const words = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x').replace(/(\d)\s*x\s*(?=\d)/g, '$1x');
const calendar = Array.from({ length: 37 }, (_, i) => new Date(Date.UTC(2026, 6, 13 + i)).toISOString().slice(0, 10));

function count(mask: number) {
  let total = 0;
  for (; mask; mask &= mask - 1) total++;
  return total;
}

export function regionalArchive() {
  const markets = read<Record<string, string>>('markets');
  const zips = Object.keys(markets).sort();
  const sources = read<Record<Category | 'storage', Publication>>('sources');
  const parts = (category: Category, file: string) => read<Row[]>(file).map(([title, capacity, points]) => ({
    category, title, capacity, points, text: words(title),
  }));
  const records = [
    ...parts('ram', 'ram'), ...parts('hdd', 'hdd'), ...parts('ssd', 'ssd-small'),
    ...parts('ssd', 'ssd-medium'), ...parts('ssd', 'ssd-large'),
  ];
  const coverage = {
    sourceRows: Object.values(sources).reduce((n, s) => n + s.rows, 0),
    titles: records.length, observations: 0, regionalObservations: 0, duplicates: 0, unknownCapacity: 0,
    dates: calendar, markets, sources, currency: 'USD',
  };
  for (const row of records) {
    for (const [, , individual, storage] of row.points) {
      const n = count(individual | storage);
      coverage.observations++;
      coverage.regionalObservations += n;
      coverage.duplicates += count(individual & storage);
      if (!row.capacity) coverage.unknownCapacity += n;
    }
  }
  if (coverage.regionalObservations + coverage.duplicates !== coverage.sourceRows) {
    throw new Error('Incomplete CostInflation archive');
  }
  const regions = (mask: number) => zips.filter((_, i) => mask & (1 << i));
  return (query: Query) => {
    const terms = words(query.q ?? '').split(/\s+/).filter(Boolean);
    const mask = query.zip ? 1 << zips.indexOf(query.zip) : (1 << zips.length) - 1;
    const results = [];
    let observations = 0, regionalObservations = 0;
    for (const row of records) {
      if (query.category && query.category !== row.category) continue;
      if (!terms.every(term => row.text.includes(term))) continue;
      const prices = row.points.filter(([day, , individual, storage]) =>
        (!query.date || calendar[day] === query.date) && ((individual | storage) & mask));
      if (!prices.length) continue;
      observations += prices.length;
      let low = Infinity, high = 0;
      for (const [, cents, individual, storage] of prices) {
        low = Math.min(low, cents);
        high = Math.max(high, cents);
        regionalObservations += count((individual | storage) & mask);
      }
      results.push({ row, prices, low, high, latest: prices.at(-1)![0] });
    }
    results.sort((a, b) => (query.order === 'low' ? a.low - b.low : b.latest - a.latest)
      || a.row.title.localeCompare(b.row.title));
    const offset = query.offset ?? 0;
    const items = results.slice(offset, offset + 25).map(({ row, prices, low, high }) => ({
      title: row.title, category: row.category, capacity: row.capacity, low, high,
      history: prices.map(([day, cents, individual, storage]) => ({
        date: calendar[day]!, cents, zips: regions((individual | storage) & mask),
        // The combined storage release can repeat exactly the same ZIP observation.
        provenance: { [row.category]: regions(individual & mask), storage: regions(storage & mask) },
      })),
    }));
    return { coverage, total: results.length, observations, regionalObservations, items };
  };
}

export function registerRegional(app: FastifyInstance) {
  let archive: ReturnType<typeof regionalArchive> | undefined;
  app.get<{ Querystring: Query }>('/api/market/regional', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 120 }, category: { type: 'string', enum: ['ram', 'ssd', 'hdd'] },
      date: { type: 'string', enum: calendar }, zip: { type: 'string', enum: Object.keys(read<Record<string, string>>('markets')) },
      order: { type: 'string', enum: ['low', 'recent'] },
      offset: { type: 'integer', minimum: 0, maximum: 100000 },
    } } },
  }, async request => (archive ??= regionalArchive())(request.query));
}
