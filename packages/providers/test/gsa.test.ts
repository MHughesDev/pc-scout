import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessLifecycle, passesQuery, type SearchContext } from '@pc-scout/core';
import { gsaAuctions, reconcileGsa } from '../src/catalog/gsa.js';
import { startProviderQuality } from '../src/runtime/quality.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';

const row = {
  SaleNo: 'ABC123', LotNo: '004', ItemName: 'Lot of 6 desktop computers',
  AuctionStatus: 'A', AucEndDt: '2099-05-03', AgencyName: 'Test Office',
  PropertyCity: 'Joplin', PropertyState: 'MO', PropertyAddr3: 'private',
  ItemDescURL: 'https://gsaauctions.gov/auctions/abc123', BiddersCount: 50,
  HighBidAmount: '125.00', Reserve: 200, COEmail: 'private',
  LotInfo: [{ LotSequence: 90, LotDescript: 'Untested, local pickup only, no warranty' }],
};
const ctx: SearchContext = {
  query: { mode: 'pc', q: 'desktop' }, signal: new AbortController().signal,
  limit: 10, now: Date.now, budgetMs: 10000, log: () => {},
};

test('credential-bound GSA search retains bid evidence and rejects previews, broken links and unrelated lots', async t => {
  const old = { ...process.env };
  t.after(() => {
    for (const key of ['PC_SCOUT_GSA_APPROVAL', 'GSA_AUCTIONS_API_KEY', 'PC_SCOUT_MODE']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  process.env.PC_SCOUT_MODE = 'live';
  delete process.env.GSA_AUCTIONS_API_KEY;
  assert.equal(gsaAuctions.supports(ctx.query), false);
  process.env.PC_SCOUT_GSA_APPROVAL = 'free-us-comparison-and-history-through:2099-12-31';
  process.env.GSA_AUCTIONS_API_KEY = 'mock-key';
  t.mock.method(bucketFor('api.gsa.gov', 1), 'acquire', async () => {});
  let calls = 0;
  let payload: unknown = { results: [
    row, row, { ...row, AuctionStatus: 'P' }, { ...row, HighBidAmount: '0.00' },
    { ...row, ItemDescURL: 'https://gsaauctions.gov.invalid/test' }, { ...row, ItemName: 'Office chairs' },
    { ...row, AucEndDt: '2026-02-31' }, { ...row, LotNo: 5, AucEndDt: '2000-01-01' },
  ] };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, 'https://api.gsa.gov/assets/gsaauctions/v2/auctions?format=JSON');
    assert.equal(new Headers(init.headers).get('X-API-KEY'), 'mock-key');
    assert.equal(init.redirect, 'error');
    return Response.json(payload);
  });
  const meter = startProviderQuality();
  const result = await meter.run(() => gsaAuctions.search(ctx));
  const quality = meter.snapshot(result);
  assert.equal(quality.sourceRows, 8);
  assert.equal(quality.extractionRejected, 5);
  assert.equal(quality.duplicates, 1);
  const [lot, expired] = result.listings;
  assert.equal(lot?.externalId, 'ABC123:4');
  assert.equal(lot?.auction?.bids, undefined);
  assert.equal(lot?.auction?.currentBid?.amount, 125);
  assert.equal(lot?.auction?.reserveMet, false);
  assert.equal(lot?.lotSize, 6);
  assert.equal(lot?.quantity, undefined);
  assert.equal(lot?.shipping.localPickupOnly, true);
  assert.equal(lot?.condition, 'for_parts');
  assert.equal(lot?.warrantyTerms, 'No warranty');
  assert.equal(lot?.location?.region, 'MO');
  assert.equal(lot?.endsAt, undefined);
  assert.equal(lot?.endsOn, '2099-05-03');
  assert.equal(passesQuery(expired!, ctx.query), false);
  assert.doesNotMatch(JSON.stringify(result), /private|mock-key/);
  payload = { results: [] };
  assert.equal((await gsaAuctions.search(ctx)).listings.length, 0);
  payload = { unexpected: [] };
  await assert.rejects(gsaAuctions.search(ctx), /Invalid GSA/);
  assert.equal(calls, 3);
});

test('a key alone, invalid dates, expired grants and lookup-only scope spend no quota', async t => {
  const old = { ...process.env };
  t.after(() => {
    for (const key of ['PC_SCOUT_GSA_APPROVAL', 'GSA_AUCTIONS_API_KEY', 'PC_SCOUT_MODE']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  process.env.PC_SCOUT_MODE = 'live';
  process.env.GSA_AUCTIONS_API_KEY = 'mock-key';
  const outbound = t.mock.method(globalThis, 'fetch', async () => Response.json({results: []}));
  for (const grant of ['', 'free-us-lookup-through:2099-12-31', 'free-us-comparison-and-history-through:2099-02-29',
    'free-us-comparison-and-history-through:2001-12-31']) {
    process.env.PC_SCOUT_GSA_APPROVAL = grant;
    assert.equal(gsaAuctions.supports(ctx.query), false);
    await assert.rejects(gsaAuctions.search(ctx), {code:'needs_credentials'});
    assert.equal((await gsaAuctions.probe!(ctx.signal)).state, 'needs_credentials');
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test('GSA row accounting survives feed order, conflicts, caps and sale-specific lot numbers', () => {
  const records = [
    { ...row, AucEndDt:'2026-12-31', LotNo:1 }, row, { ...row, LotNo:4 },
    { ...row, SaleNo:'SECOND' }, { ...row, SaleNo:'SECOND', HighBidAmount:130 },
    { ...row, SaleNo:'THIRD' }, { ...row, SaleNo:'THIRD', AucEndDt:'2099-05-04' },
    { ...row, SaleNo:'FOURTH' }, { ...row, ItemDescURL: row.ItemDescURL+'?token=private' },
    { ...row, LotNo:0 }, { ...row, AuctionStatus:'P' }, { ...row, HighBidAmount:0 },
    { ...row, ItemName:'chairs' }, null, [],
  ];
  for (const inputs of [records, [...records].reverse()]) {
    const { rows, counts } = reconcileGsa(inputs, ctx.query, Date.parse('2027-01-01'));
    assert.deepEqual(counts, { input:15, excluded:7, conflictingRows:4, duplicates:1,
      activeBids:2, endedBids:1, unmatched:1, zeroBids:1, previews:1 });
    assert.deepEqual(rows.slice(0,2).map(lot => lot.externalId).sort(), ['ABC123:4','FOURTH:4']);
    assert.doesNotMatch(JSON.stringify(rows), /private|SECOND|THIRD/);
    assert.equal(rows.at(-1)?.externalId, 'ABC123:1');
  }
  assert.throws(() => reconcileGsa(records, ctx.query, NaN), /clock/);
  assert.throws(() => reconcileGsa(records, ctx.query, 0, AbortSignal.abort()), /abort/i);
});

test('GSA rechecks distinguish unchanged bids, date extensions, expiry, cache, conflicts and service failure', async t => {
  const old = { ...process.env };
  t.after(() => {
    for (const key of ['PC_SCOUT_GSA_APPROVAL', 'GSA_AUCTIONS_API_KEY', 'PC_SCOUT_MODE']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  process.env.PC_SCOUT_MODE = 'live';
  process.env.PC_SCOUT_GSA_APPROVAL = 'free-us-comparison-and-history-through:2099-12-31';
  process.env.GSA_AUCTIONS_API_KEY = 'mock-key';
  t.mock.method(bucketFor('api.gsa.gov', 1), 'acquire', async () => {});
  let calls = 0;
  const extended = { ...row, AucEndDt:'2099-05-04' };
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 5) return new Response(null, { status:503 });
    if (calls === 4) return Response.json({ results:[row, extended, {...row, LotNo:5}] });
    return Response.json({ results:[calls === 1 ? row : extended] }, calls === 3 ? { headers:{Age:'5'} } : undefined);
  });
  const first = Date.parse('2099-05-03T23:30:00Z');
  const attempt = async (at: number) => {
    const meter = startProviderQuality();
    const result = await meter.run(() => gsaAuctions.search({ ...ctx, now: () => at }));
    const evidence = meter.snapshot(result);
    assert.equal(evidence.requests, 1);
    const lot = result.listings[0]!;
    const state = (asOf = at) => assessLifecycle({ ...lot, region:'US' }, {
      startedMs:at, observedMs:at, finishedMs:at, requests:evidence.requests,
      cacheHits:evidence.cacheHits, inconsistent:false, completed: !result.truncated,
    }, asOf).state;
    return { lot, state, evidence };
  };
  const prior = await attempt(first);
  assert.equal(prior.state(), 'verified_active');
  assert.equal(prior.state(first + 15 * 60000), 'stale');
  const next = await attempt(first + 25 * 60000);
  assert.equal(prior.lot.externalId, next.lot.externalId);
  assert.deepEqual(prior.lot.auction?.currentBid, next.lot.auction?.currentBid);
  assert.equal(next.lot.endsOn, extended.AucEndDt);
  assert.equal(prior.state(Date.parse('2099-05-04')), 'ended');
  assert.equal(next.state(Date.parse('2099-05-04')), 'verified_active');
  assert.equal(next.state(Date.parse('2099-05-05')), 'ended');
  assert.equal((await attempt(first + 26 * 60000)).state(), 'unknown');
  const partial = await attempt(first + 27 * 60000);
  assert.equal(partial.evidence.extractionRejected, 2);
  assert.equal(partial.state(), 'unknown');
  await assert.rejects(gsaAuctions.search(ctx), { status:503 });
  assert.equal(calls, 5);
});
