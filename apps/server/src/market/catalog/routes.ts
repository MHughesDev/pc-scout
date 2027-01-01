import type { FastifyInstance } from 'fastify';
import { archiveVersion } from '../refresh.mjs';
import type { CatalogEntry } from './parse.js';
import { catalogFolder, loadCatalog } from './store.js';

type Query = {
  q?: string; category?: string; date?: string; maxCents?: number; offset?: number; order?: 'name' | 'price';
};

function words(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x').replace(/(\d)\s*x\s*(?=\d)/g, '$1x');
}

// Two identical titles can refer to different variants. Do not carry a
// historical ask across a changed item, maker, part number or configuration.
function identity(row: CatalogEntry) {
  return JSON.stringify([row.item, row.brand, row.mpn, row.category, row.specs]);
}

export function catalogPage(book: ReturnType<typeof loadCatalog>, query: Query) {
  const { days, ignored, omitted } = book;
  const selected = query.date ? days.find(d => d.date === query.date) : days[0];
  if (!selected) return;
  const terms = words(query.q ?? '').split(/\s+/).filter(Boolean);
  const matches = selected.rows.filter(row => {
    if (query.category && row.category !== query.category) return false;
    if (query.maxCents !== undefined && row.cents > query.maxCents) return false;
    const text = words([row.title, row.brand, row.mpn, row.item, ...row.specs].join(' '));
    return terms.every(term => text.includes(term));
  }).sort((a, b) => (query.order === 'name' ? a.title.localeCompare(b.title) : a.cents - b.cents)
    || a.item.localeCompare(b.item));
  const offset = query.offset ?? 0;
  const items = matches.slice(offset, offset + 25).map(row => ({
    ...row, history: [] as { date: string; cents: number }[],
  }));
  const histories = new Map(items.map(row => [row.item, { key: identity(row), history: row.history }]));
  for (const day of [...days].reverse()) {
    if (day.date > selected.date) break;
    for (const row of day.rows) {
      const target = histories.get(row.item);
      if (target && identity(row) === target.key) target.history.push({ date: day.date, cents: row.cents });
    }
  }
  return {
    date: selected.date, sha256: selected.sha256, dates: days.map(d => d.date), items, total: matches.length,
    observations: days.reduce((n, d) => n + d.rows.length, 0), excluded: selected.excluded, ignored, omitted,
    source: 'https://techfuelhq.com/data/pc-parts-deal-finder/', license: 'CC BY 4.0', currency: 'USD',
  };
}

export function registerCatalog(app: FastifyInstance, folder: string | null = catalogFolder(), now = Date.now) {
  let book: ReturnType<typeof loadCatalog> | undefined;
  let version: string | undefined;
  app.get<{ Querystring: Query }>('/api/market/catalog', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 120 },
      category: { type: 'string', enum: ['ssd','hdd','ram','gpu','psu'] },
      order: { type: 'string', enum: ['price','name'] },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      maxCents: { type: 'integer', minimum: 0, maximum: 1_000_000_000 },
      offset: { type: 'integer', minimum: 0, maximum: 100_000 },
    } } },
  }, async (request, reply) => {
    let unavailable = false;
    try {
      const current = archiveVersion(folder);
      if (!book || current !== version) {
        book = loadCatalog(folder, now());
        version = current;
      }
    } catch {
      book ??= loadCatalog(null);
      unavailable = true;
    }
    const page = catalogPage(book, request.query);
    return page ? { ...page, unavailable } : reply.code(404).send({ error: 'Catalog day unavailable' });
  });
}
