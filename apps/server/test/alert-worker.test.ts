import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultRegistry, defineProvider, providerFetch, ProviderRegistry } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { CollectionWorker } from '../src/saved/worker.js';

test('an opted-in worker alerts only on matching rows while recording the entire offline batch', async t => {
  const before = { PC_SCOUT_MODE: process.env.PC_SCOUT_MODE, PC_SCOUT_SCHEDULED: process.env.PC_SCOUT_SCHEDULED };
  const id = 'ebay-us';
  const db = new Ledger(':memory:', new Set([id]));
  const registry = new ProviderRegistry([defineProvider({
    definition: { ...defaultRegistry.get(id)!.definition, credentials: undefined },
    async fetch(ctx) {
      await providerFetch('https://offline.invalid/test', { providerId: id, rps: 10, retries: 0, signal: ctx.signal });
      return [185, 210].map((price, n) => ({
        externalId: 'offer-' + n, price, currency: 'USD', availability: 'active' as const,
        title: 'DDR5 32GB RAM desktop memory', condition: 'New', url: 'https://store.merchant.org/' + n,
      }));
    },
  })]);
  const worker = new CollectionWorker(db.queue, { registry, random: () => 0 });
  t.after(async () => {
    await worker.stop();
    db.close();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  process.env.PC_SCOUT_MODE = 'live';
  process.env.PC_SCOUT_SCHEDULED = '1';
  const search = db.saved.save({
    name: 'DDR5', query: { mode: 'part', priceMax: 200, includeProviders: [id] }, intervalMinutes: 60, enabled: true,
  }, undefined, Date.now(), () => 0);
  const settings = db.alerts.settings(search.id);
  db.alerts.configure(search.id, { ...settings, rule: { ...settings.rule, enabled: true, target: 190 } });
  assert.ok(await worker.tick());
  assert.equal(db.summary().observations, 2);
  const notices = db.alerts.page().items;
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.change.kind, 'target');
  assert.equal(notices[0]?.change.amount, 185);
  assert.equal(mock.mock.callCount(), 1);
});
