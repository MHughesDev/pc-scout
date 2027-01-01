import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './inventory/ledger.js';
import { CollectionWorker, scheduledEnabled } from './saved/worker.js';
import { registerSavedSearches } from './saved/routes.js';
import { registerInventory } from './inventory/routes.js';
import { collectRun } from './inventory/collect.js';
import type { SearchQuery } from '@pc-scout/core';
import { DEFAULT_QUERY, facetsForQuery, PART_CATEGORY_OPTIONS, validAttributeFilters } from '@pc-scout/core';
import { runSearch } from '@pc-scout/engine';
import { defaultRegistry, providerReadiness, scoutMode } from '@pc-scout/providers';
import { createSession, getSession } from './search-store.js';
import { refreshRates } from './fx.js';

// Serve the SPA through the same-origin Vite proxy. Inventory is local to this installation.
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, disableRequestLogging: true });
const mode = scoutMode();
const file = process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite');
const sources = defaultRegistry.enabled().filter(p => p.definition.hasLiveFetch).map(p => p.definition.id);
const ledger = new Ledger(file, new Set(sources));
let writeFailures = 0;
const worker = scheduledEnabled() && file !== ':memory:' ? new CollectionWorker(ledger.queue, {
  onFailure: () => {
    writeFailures++;
    app.log.error('Scheduled collection interrupted. The worker will retry.');
  },
}) : undefined;
app.addHook('onClose', async () => {
  try { await worker?.stop(); } finally { ledger.close(); }
});
registerInventory(app, ledger);
registerSavedSearches(app, ledger.saved, !!worker, id => worker?.cancelIfRevoked(id));

if (mode === 'live') {
  void refreshRates();
  setInterval(() => void refreshRates(), 6 * 3600_000).unref();
}

app.get('/api/health', async () => ({
  ok: true, mode, providers: defaultRegistry.count(), liveFetchers: sources.length,
  inventory: { persistent: file !== ':memory:', writeFailures },
}));

app.get('/api/providers', async () => {
  return defaultRegistry.all().map((p) => ({
    id: p.definition.id, name: p.definition.name, tier: p.definition.tier, cost: p.definition.cost,
    category: p.definition.category, regions: p.definition.regions, kinds: p.definition.kinds,
    categories: p.definition.categories,
    readiness: providerReadiness(p), hasLiveFetch: Boolean(p.definition.hasLiveFetch),
    enabled: p.definition.enabled, disabledReason: p.definition.disabledReason,
    needsCredentials: Boolean(p.definition.credentials) && !p.definition.credentials!.env.every((k) => Boolean(process.env[k])),
    credentialHowTo: p.definition.credentials?.howTo,
  }));
});

app.get('/api/facets', async (req) => {
  const { mode, category } = req.query as { mode?: 'pc' | 'part'; category?: string };
  return { fields: facetsForQuery(mode === 'part' ? 'part' : 'pc', category), categories: PART_CATEGORY_OPTIONS, defaultQuery: DEFAULT_QUERY };
});

/** Kicks off a search; returns immediately with an id the client streams from. */
app.post('/api/search', async (req, reply) => {
  const query = { ...DEFAULT_QUERY, ...(req.body as Partial<SearchQuery>) } as SearchQuery;
  // A search may read many sources. Keep a bound on each request's memory and running time.
  const bounded = (n: number | undefined, fallback: number, max: number) =>
    Number.isSafeInteger(n) && n! > 0 ? Math.min(n!, max) : fallback;
  query.budgetMs = bounded(query.budgetMs, 25_000, 60_000);
  query.limit = bounded(query.limit, 500, 2000);
  query.perProviderLimit = bounded(query.perProviderLimit, 120, 500);
  if (query.maxProviders !== undefined) query.maxProviders = bounded(query.maxProviders, 24, defaultRegistry.count());
  if (!['pc', 'part'].includes(query.mode) || (query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 300))) {
    return reply.code(400).send({ error: 'Invalid search mode or query' });
  }
  if ('attributeFilters' in query &&
      (query.mode !== 'part' || !validAttributeFilters(query.category, query.attributeFilters))) {
    return reply.code(400).send({ error: 'Invalid category or hardware filters' });
  }
  const searchId = randomUUID();
  const session = createSession(searchId);
  const collect = collectRun(ledger, { id: searchId, mode, kind: query.mode, startedMs: Date.now() }, () => {
    writeFailures++;
    app.log.error({ searchId }, 'Failed to store search observations');
  });
  const deliver = (event: Parameters<typeof collect>[0]) => {
    const inventory = collect(event);
    const output = inventory ? { ...event, inventory } : event;
    session.push(output);
  };
  const search = { searchId, query, budgetMs: query.budgetMs, onEvent: deliver };
  void runSearch(search).catch(() => {
    deliver({ type: 'search.error', message: 'Search failed', fatal: true });
  });

  reply.code(202);
  return { searchId };
});

/** SSE stream of a running (or just-finished) search's events. */
app.get('/api/search/:id/stream', async (req, reply) => {
  const { id } = req.params as { id: string };
  const session = getSession(id);
  if (!session) { reply.code(404); return { error: 'unknown search id' }; }

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  const send = (event: unknown) => reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
  for (const e of session.events) send(e);
  if (session.done) { reply.raw.end(); return reply; }

  const listener = (e: unknown) => {
    send(e);
    if ((e as { type: string }).type === 'search.completed' || (e as { type: string }).type === 'search.error') {
      cleanup();
      reply.raw.end();
    }
  };
  const cleanup = () => session.listeners.delete(listener);
  session.listeners.add(listener);
  reply.raw.on('close', cleanup);

  return reply;
});

const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host: process.env.PC_SCOUT_HOST ?? '127.0.0.1' }).then(() => {
  worker?.start();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => { void app.close(); });
  }
  app.log.info(`PC Scout server listening on :${port} (mode=${mode}, providers=${defaultRegistry.count()})`);
});
