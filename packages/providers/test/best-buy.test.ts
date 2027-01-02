import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { retailProvider } from '../src/catalog/retail.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';
import { startProviderQuality } from '../src/runtime/quality.js';

const context = () => ({
  query: { mode: 'part' as const, q: 'DDR5' }, budgetMs: 8_000, limit: 50,
  signal: new AbortController().signal, now: Date.now, log: () => {},
});

function setup(t: TestContext) {
  for (const [name, value] of Object.entries({ BESTBUY_API_KEY: 'mock', PC_SCOUT_MODE: 'live' })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  t.mock.method(bucketFor('api.bestbuy.com', 2, 2), 'acquire', async () => {});
  return (changes = {}) => retailProvider('bestbuy', JSON.stringify({ bestbuy: {
    route: 'api', region: 'US', currency: 'USD', permission: 'collection-comparison-and-history',
    until: new Date(Date.now() + 60_000).toISOString(), ...changes,
  } }));
}

test('Best Buy declines a display-only, expired or mismatched grant and malformed keys before any request', async t => {
  const build = setup(t);
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network'); });
  for (const invalid of [{ permission: 'temporary-display' }, { region: 'CA' }, { host: 'bestbuy.com' },
    { currency: 'CAD' }, { until: new Date(Date.now() - 1).toISOString() }]) {
    await assert.rejects(build(invalid).search(context()), { code: 'fixture_only' });
  }
  const source = build();
  for (const value of ['', '  ', 'one\ntwo']) {
    process.env.BESTBUY_API_KEY = value;
    await assert.rejects(source.search(context()), /credentials|Best Buy key/);
  }
  assert.equal(network.mock.callCount(), 0);
});
