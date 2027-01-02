import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { providerReadiness } from '../src/catalog/define.js';
import { defaultRegistry } from '../src/catalog/index.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';

const source = defaultRegistry.get('ebay-us')!;
const approved = 'free-production-comparison-and-history:US:2099-01-01T00:00:00Z';
const context = (limit = 1000) => ({
  query:{ mode:'part' as const, q:'DDR5', category:'memory' as const },
  budgetMs:5000, signal:new AbortController().signal, limit, now:Date.now, log:() => {},
});

function setup(t: TestContext, response: (url: URL) => Response) {
  const env = { PC_SCOUT_MODE:'live', EBAY_CLIENT_ID:'unit-'+t.name.replace(/\W/g,''), EBAY_CLIENT_SECRET:'offline',
    PC_SCOUT_EBAY_BROWSE_APPROVAL:approved, EBAY_DETAIL_LIMIT:'0' };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  t.mock.method(bucketFor('api.ebay.com',1),'acquire',async () => {});
  return t.mock.method(globalThis,'fetch',async (url: string) => response(new URL(url)));
}

test('US approval is required before OAuth and isolated from other Browse markets', async t => {
  const wire = setup(t, () => { throw new Error('Unexpected request'); });
  assert.equal(providerReadiness(source),'ready');
  assert.equal(providerReadiness(defaultRegistry.get('ebay-ca')!),'needs_credentials');
  for (const scope of ['',approved.replace(':US:',':CA:'),approved.replace('2099','2000'),
    approved.replace('01-01','02-31'),approved.replace('production','sandbox'),
    approved.replace('and-history','only'),approved.replace(':US:',':US,*:')]) {
    process.env.PC_SCOUT_EBAY_BROWSE_APPROVAL = scope;
    assert.equal(providerReadiness(source),'needs_credentials');
    await assert.rejects(source.search(context()),/needs_credentials/);
  }
  process.env.PC_SCOUT_EBAY_BROWSE_APPROVAL = approved;
  process.env.EBAY_CLIENT_ID = 'unit-SBX-id';
  await assert.rejects(source.search(context()),/needs_credentials/);
  assert.equal(wire.mock.callCount(),0);
});
