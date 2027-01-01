import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultRegistry, defineProvider, ProviderRegistry, retailProvider } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { validateQuery } from '../src/saved/validation.js';
import { CollectionWorker } from '../src/saved/worker.js';

test('expiry of one retail grant preserves healthy sources without expanding the saved scope', async t => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const original = { ...process.env };
  t.after(() => {
    for (const key of ['PC_SCOUT_MODE', 'PC_SCOUT_SCHEDULED']) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  process.env.PC_SCOUT_MODE = 'live';
  process.env.PC_SCOUT_SCHEDULED = '1';
  const store = 'memoryc-us';
  const peer = 'ebay-us';
  const gated = retailProvider(store, JSON.stringify({ [store]: {
    permission: 'collection-comparison-and-history', route: 'merchant', region: 'US', currency: 'USD',
    path: '/feed.tsv', until: new Date(now + 60_000).toISOString(),
  } }));
  let sent = 0, checks = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent++; throw new Error('No outbound requests'); });
  const sibling = defineProvider({
    definition: { id: peer, name: 'Mock peer', tier: 'T1', cost: 'free_open', regions: ['US'],
      category: 'marketplace', kinds: ['part'], nativeFacets: [], rateLimit: { rps: 1 } },
    async fetch() { checks++; return []; },
  });
  const registry = new ProviderRegistry([sibling, gated]);
  t.mock.method(defaultRegistry, 'get', (id: string) => registry.get(id));
  const ledger = new Ledger(':memory:', new Set([peer, store]));
  t.after(() => ledger.close());
  const query = { mode: 'part', includeProviders: [peer, store] };
  ledger.saved.save({ enabled: true, name: 'Both', intervalMinutes: 15, query }, undefined, now, () => 0);
  t.mock.timers.tick(60_000);
  assert.equal(gated.definition.hasLiveFetch, false);
  assert.throws(() => validateQuery(query), TypeError);
  const worker = new CollectionWorker(ledger.queue, { registry });
  for (let window = 0; window < 2; window++) {
    assert.ok(await worker.tick());
    assert.ok(await worker.tick());
    assert.equal(await worker.tick(), false);
    assert.equal(checks, window + 1);
    assert.equal(sent, 0);
    const saved = ledger.saved.list().items[0]!;
    assert.equal(saved.status, 'partial');
    assert.equal(saved.enabled, true);
    assert.deepEqual(saved.query.includeProviders, [peer, store]);
    t.mock.timers.tick(15 * 60_000);
  }
  assert.deepEqual(ledger.recentRuns().flatMap(r => r.providers)
    .filter(p => p.provider === store).map(p => p.state), ['disabled', 'disabled']);
});
