import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bucketFor, defaultRegistry, startProviderQuality } from '../src/index.js';

function setup(t: TestContext, approval = 'search-and-history', pages = '2') {
  for (const [name, value] of Object.entries({ MELI_ACCESS_TOKEN: 'mock-token', PC_SCOUT_MLA_APPROVAL: approval,
    PC_SCOUT_MODE: 'live', PC_SCOUT_MLA_PAGES: pages })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  t.mock.method(bucketFor('api.mercadolibre.com', 1, 1), 'acquire', async () => {});
  return () => defaultRegistry.get('mercadolibre-ar')!.search({
    signal: new AbortController().signal, query: { mode: 'part', q: 'memoria DDR5' }, limit: 10,
    now: Date.now, log: () => {}, budgetMs: 5000,
  });
}

test('seller inventory access cannot enable an Argentina buyer search', async t => {
  const run = setup(t, 'seller');
  const wire = t.mock.method(globalThis, 'fetch', async () => { throw Error('blocked'); });
  await assert.rejects(run(), { code: 'needs_credentials' });
  assert.equal(wire.mock.callCount(), 0);
});
