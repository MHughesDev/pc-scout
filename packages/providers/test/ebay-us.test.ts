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

const item = (n: number) => ({ itemId:'v1|123|'+n, title:'DDR5 memory 32GB',
  itemWebUrl:'https://www.ebay.com/itm/123', price:{value:'110.00',currency:'USD'},buyingOptions:['FIXED_PRICE'] });
const token = () => Response.json({ access_token:'test',expires_in:3600 });

for (const scenario of ['repeated-next','repeated-page','repeated-offset','last-failed','page-limit']) {
  test(scenario+' stops with bounded partial evidence and local offsets only', async t => {
    const offsets: number[] = [];
    setup(t,url => {
      if (url.pathname.endsWith('/token')) return token();
      assert.equal(url.host,'api.ebay.com');
      const offset = Number(url.searchParams.get('offset'));
      offsets.push(offset);
      if (scenario === 'last-failed' && offset === 800) return new Response(null,{status:429});
      return Response.json({offset:scenario === 'repeated-offset' ? 0 : offset, limit:200, total:1200,
        itemSummaries:[item(scenario === 'repeated-page' ? 1 : offset + 1)],
        next:'https://api.ebay.com/buy/browse/v1/item_summary/search?offset='+(scenario === 'repeated-next'?0:offset+200) });
    });
    const result = await source.search(context());
    assert.equal(result.truncated,true);
    if (scenario.startsWith('repeated')) {
      assert.deepEqual(offsets,scenario === 'repeated-next' ? [0] : [0,200]);
      assert.equal(result.listings.length,1);
    } else {
      assert.deepEqual(offsets,[0,200,400,600,800]);
      assert.equal(result.listings.length,scenario === 'last-failed' ? 4 : 5);
    }
  });
}

test('one detail per selected variant, omissions counted and conflicting detail discarded', async t => {
  setup(t,url => {
    if (url.pathname.endsWith('/token')) return token();
    if (url.pathname.endsWith('/search')) return Response.json({itemSummaries:[item(1),item(1),item(2),item(3)]});
    return Response.json({itemId:item(1).itemId,mpn:'TEST',estimatedAvailabilities:[{estimatedAvailabilityStatus:'IN_STOCK'}]});
  });
  process.env.EBAY_DETAIL_LIMIT = '2';
  let audit;
  const r = await source.search({...context(),log:(_level,_message,counts) => { audit = counts; }});
  assert.equal(r.truncated,true);
  assert.deepEqual(r.listings.map(row => row.availability),['active',undefined,undefined]);
  assert.deepEqual([audit.duplicates,audit.detailsRequested,audit.detailsRead,audit.detailsOmitted],[1,2,1,2]);
});

test('grant removed during OAuth prevents any search, including reuse of the cached token', async t => {
  const wire = setup(t, url => {
    assert.ok(url.pathname.endsWith('/token'));
    delete process.env.PC_SCOUT_EBAY_BROWSE_APPROVAL;
    return token();
  });
  await assert.rejects(source.search(context()),/Approved eBay Browse/);
  await assert.rejects(source.search(context()),/needs_credentials/);
  assert.equal(wire.mock.callCount(),1);
});

test('a duplicate carrying a different ask cannot overwrite the earlier price or verify availability', async t => {
  setup(t,url => url.pathname.endsWith('/token') ? token() : Response.json({
    itemSummaries:[item(1),{...item(1),price:{value:'50.00',currency:'USD'}}],
  }));
  const result = await source.search(context());
  assert.equal(result.truncated,true);
  assert.equal(result.listings.length,1);
  assert.equal(result.listings[0].price.amount,110);
  assert.equal(result.listings[0].availability,undefined);
});
