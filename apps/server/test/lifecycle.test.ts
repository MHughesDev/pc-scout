import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessLifecycle, normalizeListing, parseFreshnessMinutes } from '@pc-scout/core';
import type { Listing, ProviderRunStatus } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';

const at = Date.UTC(2026, 1, 1);
const minute = 60_000;
const read = {
  observedMs: at, startedMs: at, finishedMs: at, completed: true, requests: 1, cacheHits: 0, inconsistent: false,
};
const active = { availability: 'active' as const, region: 'US' };

test('freshness expires at the market boundary, including slow reads and global sources', () => {
  const policy = parseFreshnessMinutes('us=2, CA=10,*=3');
  assert.equal(assessLifecycle(active, read, at + 2 * minute - 1, policy).verifiedAtMs, at);
  assert.equal(assessLifecycle(active, read, at + 2 * minute, policy).state, 'stale');
  assert.equal(assessLifecycle({ ...active, region: 'CA' }, read, at + 2 * minute, policy).state, 'verified_active');
  assert.equal(assessLifecycle({ region: 'FR' }, read, at, policy).windowMinutes, 3);
  assert.equal(assessLifecycle({}, read, at).windowMinutes, 5);
  assert.equal(assessLifecycle(active, read, at).windowMinutes, 15);
  assert.equal(assessLifecycle(active, { ...read, startedMs: at - 2 * minute }, at, policy).state, 'stale');
  for (const value of ['US=0', 'US=61', 'US=-3', 'CA=3,ca=2', 'US=NaN', 'ABC=5']) {
    assert.throws(() => parseFreshnessMinutes(value), RangeError);
  }
});

test('a past auction deadline is never a sale, and inconsistent times cannot verify a listing', () => {
  const auction = { ...active, endsAt: new Date(at + 1).toISOString() };
  assert.equal(assessLifecycle(auction, read, at).state, 'verified_active');
  assert.equal(assessLifecycle(auction, read, at + 1).state, 'ended');
  assert.equal(assessLifecycle(auction, read, at + 60 * minute).state, 'ended');
  assert.equal(assessLifecycle(auction, read, at - 1).evidence, 'invalid_time');
  assert.equal(assessLifecycle({ ...active, endsAt: 'bad' }, read, at).state, 'unknown');
  for (const patch of [{ observedMs: at + 1 }, { startedMs: at + 1 }, { finishedMs: at - 1 }, { observedMs: NaN }]) {
    const result = assessLifecycle(active, { ...read, ...patch }, at);
    assert.equal(result.state, 'unknown');
    assert.equal(result.verifiedAtMs, null);
  }
});

test('only explicit, uncached signals can verify current availability or removal', () => {
  assert.equal(assessLifecycle(active, { ...read, cacheHits: 1 }, at).evidence, 'cache_possible');
  assert.equal(assessLifecycle({ quantity: 1 }, read, at).state, 'unknown');
  assert.equal(assessLifecycle({ quantity: 0 }, read, at).state, 'unavailable');
  assert.equal(assessLifecycle({ availability: 'unavailable' }, read, at).state, 'unavailable');
  assert.equal(assessLifecycle({ ...active, quantity: 0 }, read, at).state, 'unknown');
  for (const availability of ['active', 'removed'] as const) {
    for (const patch of [{ cacheHits: 1 }, { cacheHits: null }, { requests: 0 }, { completed: false }, { inconsistent: true }]) {
      const result = assessLifecycle({ availability }, { ...read, ...patch }, at);
      assert.equal(result.state, 'unknown');
      assert.equal(result.verifiedAtMs, null);
    }
  }
});

function collect(id: string, ms: number, availability?: Listing['availability']): CollectionRun {
  const found = availability !== undefined;
  const rows = found ? 1 : 0;
  const offered = availability === 'active' ? 1 : 0;
  const status: ProviderRunStatus = {
    providerId: 'shop', name: 'Shop', tier: 'T4', cost: 'free_open', state: 'done',
    pages: 1, elapsedMs: 2, fetched: rows, kept: offered, postFiltered: rows - offered, rawReceived: rows,
    quality: {
      requests: 1, cacheHits: 0, sourceRows: rows, duplicates: 0, capped: 0, extractionRejected: 0,
      unavailable: rows - offered, layoutErrors: 0, reasons: {},
    },
  };
  const batches = new Map<string, Listing[]>();
  if (found) {
    const listing = normalizeListing({
      externalId: 'A', title: 'DDR5 RAM', price: 100, url: 'https://store.merchant.org/ram', availability,
    }, { provider: { id: 'shop', tier: 'T4', name: 'Shop', region: 'US' }, kind: 'part' })!;
    batches.set('shop', [{ ...listing, fetchedAt: new Date(ms).toISOString() }]);
  }
  return {
    id, startedMs: ms, finishedMs: ms + 2, mode: 'live', kind: 'part', outcome: 'completed',
    providers: [status], batches,
  };
}

test('outages and misses never change the latest offer, and reappearance supersedes a removal', t => {
  const db = new Ledger(':memory:', new Set(['shop']), parseFreshnessMinutes('US=2'));
  t.after(() => db.close());
  const latest = (ms: number) => db.inventory({}, ms).items[0]!;
  db.record(collect('first', at, 'active'));
  db.record(collect('no-match', at + 5));
  const outage = collect('offline', at + 10);
  outage.providers[0]!.state = 'timeout';
  db.record(outage);
  const first = latest(at + 20);
  assert.equal(first.lifecycle?.state, 'verified_active');
  assert.equal(first.lastSeenMs, at);
  assert.equal(latest(at + 2 * minute).lifecycle?.state, 'stale');

  const removed = at + 3 * minute;
  db.record(collect('explicit', removed, 'removed'));
  assert.equal(latest(removed + 5).lifecycle?.state, 'removed');
  const back = removed + minute;
  db.record(collect('returned', back, 'active'));
  db.record(collect('late', removed + 10, 'unavailable'));
  const item = latest(back + 5);
  assert.equal(item.offerId, first.offerId);
  assert.equal(item.firstSeenMs, at);
  assert.equal(item.lastSeenMs, back);
  assert.equal(item.lifecycle?.verifiedAtMs, back);
  const history = db.history(item.offerId, {}, back + 5).items;
  assert.deepEqual(history.map(row => row.data.availability), ['active', 'unavailable', 'removed', 'active']);
  assert.equal(history[1]?.lifecycle, undefined);
});

test('cache replays cannot refresh legacy reads or hide clock rollback in the inventory API', t => {
  const db = new Ledger(':memory:', new Set(['shop']));
  t.after(() => db.close());
  const legacy = collect('legacy', at, 'active');
  delete legacy.providers[0]!.quality;
  db.record(legacy);
  assert.equal(db.inventory({}, at + 5).items[0]?.lifecycle?.evidence, 'unmeasured_read');
  const mixed = collect('mixed', at + 10, 'active');
  mixed.providers[0]!.quality!.cacheHits = 1;
  assert.equal(db.record(mixed).observed, 0);
  const item = db.inventory({}, at + 20).items[0]!;
  assert.equal(item.lifecycle?.evidence, 'unmeasured_read');
  assert.equal(item.lastSeenMs, at);
  assert.equal(db.inventory({}, at - 1).items[0]?.lifecycle?.evidence, 'invalid_time');
  assert.equal(db.quality(1, at + 20).providers[0]!.current.repeated, 1);
});

test('an exact provider window overrides the region and wildcard without changing other providers', t => {
  const policy = parseFreshnessMinutes('US=5,@SHOP=1,@ebay-us=3,*=4');
  const db = new Ledger(':memory:', new Set(['shop']), policy);
  t.after(() => db.close());
  db.record(collect('fresh', at, 'active'));
  assert.equal(db.inventory({}, at + minute - 1).items[0]?.lifecycle?.state, 'verified_active');
  assert.equal(db.history(1, {}, at + minute).items[0]?.lifecycle?.state, 'stale');
  assert.equal(assessLifecycle(active, { ...read, provider: 'ebay-us' }, at, policy).windowMinutes, 3);
  assert.equal(assessLifecycle(active, { ...read, provider: 'ebay-ca' }, at, policy).windowMinutes, 5);
  for (const value of ['@=1', '@s=0', '@s=65', '@S=2,@s=3', '@s %=1', '@*=1', '@-test=3']) {
    assert.throws(() => parseFreshnessMinutes(value), RangeError);
  }
});

test('partial reads and storage failures retain historical prices but cannot verify stock', t => {
  const db = new Ledger(':memory:', new Set(['shop']));
  t.after(() => db.close());
  const partial = collect('partial', at, 'active');
  partial.providers[0]!.truncated = true;
  db.record(partial);
  assert.equal(db.history(1, {}, at + 5).items[0]?.lifecycle?.evidence, 'incomplete_read');
  const failed = collect('failed', at + 10, 'active');
  const source = failed.providers[0]!;
  source.fetched = source.rawReceived = source.quality!.sourceRows = 2;
  source.postFiltered = 1;
  const batch = failed.batches.get('shop')!;
  batch.push({ ...batch[0]!, externalId: 'bad', url: 'javascript:void(0)' });
  assert.equal(db.record(failed).rejected, 1);
  assert.equal(db.inventory({}, at + 20).items[0]?.lifecycle?.evidence, 'incomplete_read');
  assert.equal(db.history(1).items.length, 2);
  assert.equal(db.quality(1, at + 20).providers[0]?.current.networkMatches, 0);
});
