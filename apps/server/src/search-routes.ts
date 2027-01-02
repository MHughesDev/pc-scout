import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { CONDITION_GROUPS, DEFAULT_QUERY, validAttributeFilters, type SearchQuery } from '@pc-scout/core';
import { runSearch } from '@pc-scout/engine';
import { defaultRegistry } from '@pc-scout/providers';
import { collectRun } from './inventory/collect.js';
import type { Ledger } from './inventory/ledger.js';
import { SearchStore } from './search-store.js';

const textFilters = new Set([
  'q', 'currency', 'shipsTo', 'postalCode', 'sort', 'specMode', 'mode', 'cpuModel', 'gpuModel',
  'resolutionMin', 'category', 'mpn',
]);
const listFilters = new Set([
  'excludeTerms', 'conditions', 'conditionGroups', 'listingTypes', 'sellerTypes', 'excludeSellers',
  'countries', 'excludeCountries', 'includeProviders', 'excludeProviders', 'providerTiers', 'regions',
  'systemTypes', 'brands', 'cpuBrands', 'cpuFamilies', 'cpuSockets', 'gpuBrands', 'gpuSeries', 'ramTypes',
  'psuEfficiency', 'os', 'panelTypes', 'includes', 'faultTypes', 'gpuSegment', 'chipsets', 'mbFormFactors',
  'memoryTypes', 'memoryFormFactors', 'storageMedia', 'storageFormFactors', 'nandTypes', 'psuModularity',
  'psuFormFactors', 'caseTypes', 'caseSupports', 'radiatorSupport', 'coolerTypes', 'coolerSockets',
  'syncTypes', 'networkClass', 'networkSpeed', 'switchTypes', 'keyboardSizes',
]);

/** Bound work before scheduling any providers. Hardware-specific predicates stay in core. */
function parseSearch(body: unknown): SearchQuery | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const query = { ...DEFAULT_QUERY, ...body } as SearchQuery;
  const entries = Object.entries(body);
  if (entries.length > 256) return;
  const text = (v: unknown) => typeof v === 'string' && v.length <= 300;
  for (const [key, value] of entries) {
    if (key.length > 64) return;
    if (key === 'attributeFilters') {
      if (query.mode !== 'part' || !validAttributeFilters(query.category, value)) return;
    } else if (textFilters.has(key)) {
      if (!text(value)) return;
    } else if (listFilters.has(key) || key === 'radiatorSizeMm' || key === 'fanSizeMm') {
      if (!Array.isArray(value) || value.length > 256 || !value.every(listFilters.has(key) ? text : Number.isFinite)) return;
      if (key === 'conditionGroups' && !value.every(v => Object.hasOwn(CONDITION_GROUPS, v))) return;
    } else if (typeof value !== 'boolean' && !Number.isFinite(value)) return;
  }
  if (!['pc', 'part'].includes(query.mode)) return;
  const bounded = (n: number | undefined, fallback: number, max: number) =>
    Number.isSafeInteger(n) && n! > 0 ? Math.min(n!, max) : fallback;
  query.budgetMs = bounded(query.budgetMs, 25_000, 60_000);
  query.limit = bounded(query.limit, 500, 2000);
  query.perProviderLimit = bounded(query.perProviderLimit, 120, 500);
  if (query.maxProviders !== undefined) query.maxProviders = bounded(query.maxProviders, 24, defaultRegistry.count());
  return query;
}

const browser = (req: FastifyRequest) => req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined;

export function registerSearch(
  app: FastifyInstance, ledger: Ledger, mode: 'fixtures' | 'live', onFailure: () => void,
  run = runSearch,
) {
  const sessions = new SearchStore();
  const jobs = new Map<AbortController, Promise<unknown>>();
  let draining = false;
  // Stop in-flight adapters and let their terminal ledger writes finish before onClose closes SQLite.
  app.addHook('preClose', async () => {
    draining = true;
    for (const controller of jobs.keys()) controller.abort();
    await Promise.allSettled(jobs.values());
    sessions.close();
  });

  app.post('/api/search', async (req, reply) => {
    if (draining) return reply.code(503).send({ error: 'Server closing' });
    const query = parseSearch(req.body);
    if (!query) return reply.code(400).send({ error: 'Invalid search request' });
    const searchId = randomUUID();
    // A separate path per search also handles concurrent starts from two tabs.
    const owner = browser(req) ? randomUUID() : 'local';
    const session = sessions.create(searchId, owner);
    if (!session) return reply.code(429).header('Retry-After', 1).send({ error: 'Too many active searches' });
    if (owner !== 'local') {
      reply.header('Set-Cookie', 'pc_scout_stream=' + owner + '; HttpOnly; SameSite=Strict; Max-Age=600; Path=/api/search/' + searchId + '/stream');
    }
    const collect = collectRun(ledger, { id: searchId, mode, kind: query.mode, startedMs: Date.now() }, () => {
      onFailure();
      app.log.error({ searchId }, 'Failed to store search observations');
    });
    const deliver = (event: Parameters<typeof collect>[0]) => {
      const inventory = collect(event);
      const output = inventory ? { ...event, inventory } : event;
      session.push(output);
    };
    const controller = new AbortController();
    const job = run({ searchId, query, budgetMs: query.budgetMs, onEvent: deliver, signal: controller.signal,
      retainRanked: (rows, size) => session.retain(rows, size),
      readFx: now => ledger.valuations.liveFx(now) })
      .catch(() => deliver({ type: 'search.error', message: 'Search failed', fatal: true }))
      .finally(() => jobs.delete(controller));
    jobs.set(controller, job);
    return reply.code(202).send({ searchId });
  });

  function owned(req: FastifyRequest, id: string) {
    const cookie = /(?:^|;\s*)pc_scout_stream=([0-9a-f-]{36})(?:;|$)/.exec(req.headers.cookie ?? '');
    const owner = cookie?.[1] ?? (browser(req) ? '' : 'local');
    return sessions.get(id, owner);
  }

  // Use a child of /stream to respect the initiating tab's existing path-scoped cookie.
  app.get<{ Params: { id: string; page: string } }>('/api/search/:id/stream/pages/:page', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const token = req.headers['x-scout-snapshot'];
    if (typeof token !== 'string' || !/^(0|[1-9][0-9]{0,5})$/.test(req.params.page) ||
        Object.keys(req.query as object).length) return reply.code(400).send({ error: 'Invalid page request' });
    const page = owned(req,req.params.id)?.page(token, Number(req.params.page));
    if (!page) return reply.code(404).send({ error: 'Page unavailable or expired' });
    return { searchId: req.params.id, ...page };
  });

  app.get<{ Params: { id: string } }>('/api/search/:id/stream', async (req, reply) => {
    const session = owned(req,req.params.id);
    if (!session) return reply.code(404).send({ error: 'unknown search id' });
    if (session.full) return reply.code(429).header('Retry-After', 1).send({ error: 'Too many subscribers' });

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    session.stream(reply.raw);
    return reply;
  });
}
