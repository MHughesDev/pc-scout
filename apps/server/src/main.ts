import { homedir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './inventory/ledger.js';
import { CollectionWorker, scheduledEnabled } from './saved/worker.js';
import { registerSavedSearches } from './saved/routes.js';
import { registerInventory } from './inventory/routes.js';
import { DEFAULT_QUERY, facetsForQuery, PART_CATEGORY_OPTIONS } from '@pc-scout/core';
import { defaultRegistry, providerReadiness, scoutMode } from '@pc-scout/providers';
import { localServer, loopbackHost } from './access.js';
import { registerSearch } from './search-routes.js';
import { registerMarket } from './market/index.js';
import { refreshRates } from './fx.js';

// Serve the SPA through the same-origin Vite proxy. Inventory is local to this installation.
const host = loopbackHost(process.env.PC_SCOUT_HOST);
const app = localServer({ token: process.env.PC_SCOUT_ACCESS_TOKEN, logLevel: process.env.LOG_LEVEL ?? 'info' });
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
registerSavedSearches(app, ledger.saved, !!worker, id => worker?.cancelIfRevoked(id), ledger.alerts);

if (mode === 'live') {
  void refreshRates(ledger.valuations);
  setInterval(() => void refreshRates(ledger.valuations), 6 * 3600_000).unref();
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

registerMarket(app);
registerSearch(app, ledger, mode, () => { writeFailures++; });

const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host }).then(() => {
  worker?.start();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => { void app.close(); });
  }
  app.log.info(`PC Scout server listening on :${port} (mode=${mode}, providers=${defaultRegistry.count()})`);
});
