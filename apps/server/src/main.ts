import { registerHddIndex } from './market/hddhunt/routes.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './inventory/ledger.js';
import { CollectionWorker, scheduledEnabled } from './saved/worker.js';
import { registerSavedSearches } from './saved/routes.js';
import { registerInventory } from './inventory/routes.js';
import { DEFAULT_QUERY, facetsForQuery, PART_CATEGORY_OPTIONS } from '@pc-scout/core';
import { defaultRegistry, scoutMode } from '@pc-scout/providers';
import { localServer, loopbackHost } from './access.js';
import { registerSearch } from './search-routes.js';
import { capabilityCounts, registerSources } from './sources.js';
import { registerStorageModels } from './storage-models/routes.js';
import { registerMarket } from './market/index.js';
import { registerEnergy } from './energy/routes.js';
import { registerComponents } from './components/routes.js';
import { gpuCloudRoutes } from './components/gpu-cloud/routes.js';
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
  readFx: now => ledger.valuations.liveFx(now),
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
  ok: true, mode, ...capabilityCounts(defaultRegistry.all()),
  inventory: { persistent: file !== ':memory:', writeFailures },
}));

registerSources(app, ledger, mode);

app.get('/api/facets', async (req) => {
  const { mode, category } = req.query as { mode?: 'pc' | 'part'; category?: string };
  return { fields: facetsForQuery(mode === 'part' ? 'part' : 'pc', category), categories: PART_CATEGORY_OPTIONS, defaultQuery: DEFAULT_QUERY };
});

registerHddIndex(app);
registerStorageModels(app);
registerMarket(app);
registerEnergy(app);
registerComponents(app);
gpuCloudRoutes(app);
registerSearch(app, ledger, mode, () => { writeFailures++; });

const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host }).then(() => {
  worker?.start();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => { void app.close(); });
  }
  app.log.info(`PC Scout server listening on :${port} (mode=${mode}, providers=${defaultRegistry.count()})`);
});
