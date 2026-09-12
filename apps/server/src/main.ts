import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import type { SearchQuery } from '@pc-scout/core';
import { DEFAULT_QUERY, facetsForQuery, PART_CATEGORY_OPTIONS } from '@pc-scout/core';
import { runSearch } from '@pc-scout/engine';
import { defaultRegistry } from '@pc-scout/providers';
import { createSession, getSession } from './search-store.js';
import { refreshRates } from './fx.js';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
await app.register(cors, { origin: true });

void refreshRates();
setInterval(() => void refreshRates(), 6 * 3600_000).unref();

app.get('/api/health', async () => ({ ok: true, mode: process.env.PC_SCOUT_MODE ?? 'fixtures', providers: defaultRegistry.count() }));

app.get('/api/providers', async () => {
  return defaultRegistry.all().map((p) => ({
    id: p.definition.id, name: p.definition.name, tier: p.definition.tier, cost: p.definition.cost,
    category: p.definition.category, regions: p.definition.regions, kinds: p.definition.kinds,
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
  const searchId = randomUUID();
  const session = createSession(searchId);
  const controller = new AbortController();

  void runSearch({
    query,
    signal: controller.signal,
    budgetMs: query.budgetMs,
    onEvent: (event) => session.push(event),
  }).catch((err) => {
    session.push({ type: 'search.error', message: err instanceof Error ? err.message : String(err), fatal: true });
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
    'Access-Control-Allow-Origin': '*',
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
  req.raw.on('close', cleanup);

  return reply;
});

const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host: '0.0.0.0' }).then(() => {
  app.log.info(`PC Scout server listening on :${port} (mode=${process.env.PC_SCOUT_MODE ?? 'fixtures'}, providers=${defaultRegistry.count()})`);
});
