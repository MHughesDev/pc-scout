import type { FastifyInstance } from 'fastify';
import { billingTypes, credit, validate, type Edition } from './release.js';
import { openEdition } from './store.js';

type Query = Record<string, string>;
const natural = (s: string) => /^(?:0|[1-9][0-9]{0,5})$/.test(s);
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[-_]/g, ' ');

export function searchEdition(edition: Edition) {
  const { models, prices, collectedAt } = edition;
  const counts = validate(edition);
  const names = new Map(models.data.map(r => [r.gpu_slug, fold([r.gpu_slug, r.name, r.vendor].join(' '))]));
  const modelText = models.data.map(r => fold([names.get(r.gpu_slug), r.form_factor, r.memory.type,
    r.memory.capacity_gb + 'GB', r.silicon.architecture, r.market_class].join(' ')));
  const info = {
    credit, counts, collectedAt, models: models.header, rentals: prices.header,
    firstWeek: prices.meta.first_week, latestWeek: prices.meta.latest_week, unit: prices.meta.unit,
    disclaimer: prices.meta.disclaimer,
  };
  const rates = [...prices.data].sort((a, b) => b.date.localeCompare(a.date));
  return (query: Query) => {
    const { view = 'models', q = '', billing, months, week, offset = '0', limit = '20' } = query;
    if (Object.entries(query).some(([k, v]) => !['view', 'q', 'billing', 'months', 'week', 'offset', 'limit'].includes(k) ||
        typeof v !== 'string') || q.length > 100 || !['models', 'rates'].includes(view) ||
        !natural(limit) || +limit < 1 || +limit > 50 || !natural(offset) || +offset > 60_000 ||
        (view === 'models' && [billing, months, week].some(v => v !== undefined)) ||
        (billing !== undefined && !billingTypes.includes(billing)) ||
        (months !== undefined && (!natural(months) || +months < 1 || +months > 120)) ||
        (week !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(week) || new Date(week).getUTCDay() !== 1 ||
          !new Date(week).toISOString().startsWith(week)))) throw Error('Invalid GPU search');
    const terms = fold(q).split(/\s+/).filter(Boolean);
    const match = (s: string) => terms.every(term => s.includes(term));
    // Rates match model names only. A variant filter would imply a board-specific quote.
    const matches = view === 'models' ? models.data.filter((_, i) => match(modelText[i]!)) :
      rates.filter(r => (!billing || r.billing_type === billing) && (!months || r.reservation_months === +months) &&
        (!week || r.date === week) && match(names.get(r.gpu_slug)!));
    return { view, ...info, total: matches.length, offset: +offset, items: matches.slice(+offset, Number(offset) + Number(limit)) };
  };
}

export function gpuCloudRoutes(app: FastifyInstance) {
  let search: ReturnType<typeof searchEdition> | undefined;
  app.get<{ Querystring: Query }>('/api/components/gpu-cloud', async (request, reply) => {
    try { search ??= searchEdition(openEdition(process.env.PC_SCOUT_GPU_CLOUD_DIR)); }
    catch { return reply.code(503).send({ error: 'GPU publication unavailable' }); }
    try { return search(request.query); }
    catch { return reply.code(400).send({ error: 'Invalid GPU search' }); }
  });
}
