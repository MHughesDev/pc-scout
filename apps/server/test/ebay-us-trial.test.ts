import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runSearch } from '@pc-scout/engine';
import { defaultRegistry, ProviderRegistry } from '@pc-scout/providers';
import { bucketFor } from '../../../packages/providers/src/runtime/rate-limiter.js';
import { collectRun } from '../src/inventory/collect.js';
import { Ledger } from '../src/inventory/ledger.js';

test('two intercepted US fixed and auction passes retain original variant offers after reopening', async t => {
  const settings = {PC_SCOUT_MODE:'live',EBAY_CLIENT_ID:'unit-test',EBAY_CLIENT_SECRET:'mock',EBAY_DETAIL_LIMIT:'1',
    PC_SCOUT_EBAY_BROWSE_APPROVAL:'free-production-comparison-and-history:US:2099-01-01T00:00:00Z'};
  for (const [key,value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const root = mkdtempSync(join(tmpdir(),'ebay-trial-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const file = join(root,'test.sqlite');
  t.mock.timers.enable({ apis:['Date'], now:Date.parse('2026-12-01T12:00:00Z') });
  t.mock.method(bucketFor('api.ebay.com',1),'acquire',async () => {});
  let pass = 0, requests = 0;
  t.mock.method(globalThis,'fetch',async (input:string,init:RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin,'https://api.ebay.com');
    requests++;
    if (url.pathname.endsWith('/token')) return Response.json({access_token:'intercepted',expires_in:7200});
    assert.equal(new Headers(init.headers).get('X-EBAY-C-MARKETPLACE-ID'),'EBAY_US');
    if (!url.pathname.endsWith('/search')) {
      const itemId = decodeURIComponent(url.pathname.split('/').at(-1)!);
      const estimatedAvailabilities = itemId.endsWith('|1') ? [{estimatedAvailabilityStatus:'IN_STOCK'}] : undefined;
      return Response.json({itemId,estimatedAvailabilities});
    }
    const auction = url.searchParams.get('filter')?.includes('AUCTION');
    const row = {
      itemId:'v1|123|'+(auction?2:1),itemWebUrl:'https://www.ebay.com/itm/123',title:'DDR5 32GB RAM kit (2x16GB)',
      price:{value:String(auction?160:120-pass),currency:'USD'},
      buyingOptions:auction?['AUCTION','FIXED_PRICE']:['FIXED_PRICE'],
      ...(auction && {currentBidPrice:{value:String(90+pass),currency:'USD'},bidCount:3+pass,
        itemEndDate:'2026-12-05T00:00:00Z'}),
    };
    return Response.json({itemSummaries:[row,row],total:2});
  });
  const id = 'ebay-us', registry = new ProviderRegistry([defaultRegistry.get(id)!]);
  for (pass = 0; pass < 2; pass++) {
    const db = new Ledger(file,new Set([id]));
    try {
      for (const format of ['fixed','auction'] as const) {
        const result = await runSearch({
          registry, query:{mode:'part',q:'DDR5',category:'memory',listingTypes:[format],includeProviders:[id]},
          onEvent:collectRun(db,{ id:format+pass,mode:'live',startedMs:Date.now(),kind:'part' },
            () => assert.fail('Unable to write intercepted offer')),
        });
        assert.equal(result.byProvider[0]?.quality?.duplicates,1);
        assert.equal(result.byProvider[0]?.truncated,false);
      }
      assert.equal(db.summary().offers,2);
      assert.equal(db.summary().observations,(pass+1)*2);
    } finally { db.close(); }
    t.mock.timers.tick(60_000);
  }
  assert.equal(requests,9);
  const reopened = new Ledger(file,new Set([id]));
  try {
    const rows = reopened.inventory({provider:id}).items;
    const fixed = rows.find(r => r.externalId.endsWith('|1'))!, auction = rows.find(r => r.externalId.endsWith('|2'))!;
    assert.deepEqual(reopened.history(fixed.offerId).items.map(r => r.data.price.amount),[119,120]);
    assert.deepEqual(reopened.history(auction.offerId).items.map(r => [r.data.currentBid?.amount,r.data.buyItNow?.amount]),
      [[91,160],[90,160]]);
    assert.equal(fixed.lifecycle?.state,'verified_active');
    assert.equal(auction.lifecycle?.state,'unknown');
  } finally { reopened.close(); }
});
