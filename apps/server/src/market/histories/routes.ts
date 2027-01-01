import type { FastifyInstance } from 'fastify';
import { catalogFolder, loadCatalog } from '../catalog/store.js';
import { archiveVersion } from '../refresh.mjs';
import { categories, license, source, type Category } from './release.js';
import { historiesFolder, loadHistories } from './store.js';

type Query = {
  category?: Category; date?: string; q?: string; group?: string; order?: 'date' | 'price'; offset?: number;
};
const words = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x').replace(/(\d)\s*x\s*(?=\d)/g, '$1x');
const compact = (text: string) => words(text).replace(/[^a-z0-9]/g, '');

export function buildReport(root?: string | null) {
  const { series, ...summary } = loadHistories(root);
  const catalog = loadCatalog(root === null ? null : catalogFolder(root));
  const dates = new Set<string>();
  const catalogDates = new Set(catalog.days.map(d => d.date));
  const catalogTitles = new Map<string, string[]>();
  for (const day of catalog.days) {
    for (const row of day.rows) {
      const key = day.date + '/' + row.category + '/' + row.cents;
      const titles = catalogTitles.get(key) ?? [];
      titles.push(compact(row.title));
      catalogTitles.set(key, titles);
    }
  }
  const items = series.flatMap(s => s.rows.map(([date, group, version, index, cents]) => {
    dates.add(date);
    const label = s.groups[group]![0]!, title = s.titles[index]!;
    const candidates = catalogTitles.get(date + '/' + s.category + '/' + cents);
    const text = compact(title);
    // A publisher title can be cut short on either side. Only flag candidates,
    // never attach a catalog SKU, condition, seller or availability.
    const overlap = !!candidates?.some(other => Math.min(text.length, other.length) >= 48 &&
      (other.startsWith(text) || text.startsWith(other)));
    return { date, group, label, title, category:s.category, cents, method:source(s.category).method + version, overlap };
  }));
  const coverage = series.map(s => ({
    category:s.category, page:source(s.category).page, observations:s.rows.length,
    sha256:s.sha256, version:s.version, raw:s.count, groups:Object.keys(s.groups).length,
    discovery:s.discovery, conflicts:s.conflicts, missingMethod:s.missingMethod, duplicates:s.duplicates,
  }));
  const orderedDates = [...dates].sort().reverse();
  const overlap = { possible:items.filter(item => item.overlap).length,
    dates:orderedDates.filter(d => catalogDates.has(d)), incomplete:!!(catalog.ignored || catalog.omitted) };
  return (query: Query) => {
    const terms = words(query.q ?? '').split(/\s+/).filter(Boolean);
    const date = query.date === 'latest' ? summary.date : query.date;
    const filtered = items.filter(item => {
      if ((query.category && query.category !== item.category) || (date && date !== item.date) ||
          (query.group && query.group !== item.group)) return false;
      if (!terms.length) return true;
      const text = words([item.title, item.group, item.label, item.method].join(' '));
      return terms.every(term => text.includes(term));
    });
    filtered.sort((a,b) => (query.order === 'price' ? a.cents - b.cents : 0) ||
      b.date.localeCompare(a.date) || a.category.localeCompare(b.category) || a.group.localeCompare(b.group));
    const offset = query.offset ?? 0;
    return { ...summary, license, coverage, overlap, dates:orderedDates, total:filtered.length, offset,
      items:filtered.slice(offset, offset + 25) };
  };
}

export function registerHistories(app: FastifyInstance, root?: string | null) {
  let report: ReturnType<typeof buildReport> | undefined;
  let previous: string | undefined;
  app.get<{ Querystring: Query }>('/api/market/histories', {
    schema: { querystring: { type:'object', additionalProperties:false, properties:{
      q:{type:'string', maxLength:120}, group:{type:'string', pattern:'^[a-z0-9][a-z0-9-]{1,90}$'},
      category:{type:'string', enum:[...categories]}, order:{type:'string', enum:['price','date']},
      date:{type:'string', pattern:'^(latest|[0-9]{4}-[0-9]{2}-[0-9]{2})$'},
      offset:{type:'integer', minimum:0, maximum:200_000},
    }, dependencies:{group:['category']} } },
  }, async (request, reply) => {
    reply.header('Cache-Control','no-store');
    try {
      const version = root === null ? '' : archiveVersion(historiesFolder(root)) + '/' + archiveVersion(catalogFolder(root));
      if (!report || previous !== version) {
        report = buildReport(root);
        previous = version;
      }
      return report(request.query);
    } catch {
      return reply.code(503).send({error:'Check the history and catalog archives.'});
    }
  });
}
