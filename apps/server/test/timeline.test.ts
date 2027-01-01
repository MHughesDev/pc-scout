import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import type { RawListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import { at, run, sources } from './valuation-fixture.js';

const published = at - 86_400_000;
function capture(n: number, patch: Partial<RawListing> = {}) {
  return run(String(n), {
    externalId: 'shared-id', url: 'https://shop.merchant.org/shared-id',
    postedAt: new Date(published).toISOString(), ...patch,
  }, at + n * 1000);
}

test('retained clocks survive restart, late arrivals and replay without turning historical verification into fresh stock', t => {
  t.mock.timers.enable({ apis: ['Date'], now: at + 86_400_000 });
  const dir = mkdtempSync(join(tmpdir(), 'scout-clocks-'));
  const path = join(dir, 'inventory.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Ledger(path, sources);
  try {
    db.record(capture(0));
    db.record(capture(3, { price: 99, availability: 'unavailable' }));
    db.record(capture(2, { price: 99, availability: 'unavailable' }));
    db.record(capture(1, { price: 99 }));
    assert.equal(db.record(capture(1, { price: 89 })).status, 'replay');
    db.record(capture(4, { price: 99, availability: undefined }));
    const partial = capture(5, { price: 30 });
    partial.providers[0]!.truncated = true;
    db.record(partial);
    const failed = capture(6, { price: 20 });
    failed.outcome = 'error';
    db.record(failed);
    const cached = capture(7, { price: 10 });
    cached.providers[0]!.quality!.cacheHits = 1;
    assert.equal(db.record(cached).observed, 0);
  } finally { db.close(); }
  const reopened = new Ledger(path, sources);
  try {
    assert.deepEqual(reopened.timeline(1), {
      offerId: 1, observationId: 7, publishedMs: published, capturedMs: at + 6000, lastVerifiedMs: at + 4000,
      lastStockSignalMs: at + 3000, availabilityChangedMs: at + 2000,
      priceChangedMs: { ask: at + 1000, bid: null, buy_now: null }, verified: 5, considered: 7, boundary: null,
    });
    assert.equal(reopened.inventory().items[0]!.lifecycle?.state, 'stale');
    assert.equal(reopened.timeline(2), undefined);
    reopened.record(capture(8, { price: 99, availability: 'unavailable' }));
    assert.equal(reopened.timeline(1)!.availabilityChangedMs, at + 2000);
    assert.equal(reopened.timeline(1)!.priceChangedMs.ask, at + 1000);
    assert.equal(reopened.timeline(1)!.lastVerifiedMs, at + 8000);
  } finally { reopened.close(); }
});

test('opening amounts and bidless auctions never seed a bid change or an asking price', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(capture(0, { auction: { bids: 0, currentBid: 10, buyItNow: 90 } }));
  db.record(capture(1, { auction: { bids: 1, currentBid: 50, buyItNow: 90 } }));
  assert.deepEqual(db.timeline(1)!.priceChangedMs, { ask: null, bid: null, buy_now: null });
  db.record(capture(2, { auction: { bids: 2, currentBid: 55, buyItNow: 90 } }));
  db.record(capture(3, { auction: { bids: 2, currentBid: 55, buyItNow: 85 } }));
  assert.deepEqual(db.timeline(1)!.priceChangedMs, { ask: null, bid: at + 2000, buy_now: at + 3000 });
});

test('relisted, conflicting and simultaneous observations do not cross series boundaries', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(capture(0));
  db.record(capture(1, { currency: 'CAD', price: 30 }));
  assert.equal(db.timeline(1)!.boundary, 'new_series');
  assert.equal(db.timeline(1)!.priceChangedMs.ask, null);
  db.record(capture(2, { price: 40 }));
  const tied = capture(2, { price: 70 });
  tied.id = 'same-time';
  db.record(tied);
  assert.equal(db.timeline(1)!.boundary, 'time_tie');
  assert.equal(db.timeline(1)!.priceChangedMs.ask, null);
  assert.equal(db.timeline(1)!.lastVerifiedMs, null);
  db.record(capture(3, { price: 85, postedAt: new Date(at + 5000) }));
  assert.equal(db.timeline(1)!.publishedMs, null);
  assert.equal(db.timeline(1)!.boundary, 'new_series');
});

test('unmeasured history, conflicting availability and future dates cannot verify an offer', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const legacy = capture(1);
  delete legacy.providers[0]!.quality;
  db.record(legacy);
  db.record(capture(2, { price: 70, quantity: 0, availability: 'active' }));
  db.record(capture(3));
  const report = db.timeline(1, at + 2500)!;
  assert.equal(report.publishedMs, null);
  assert.equal(report.capturedMs, null);
  assert.equal(report.lastVerifiedMs, null);
  assert.equal(report.priceChangedMs.ask, null);
  assert.equal(report.availabilityChangedMs, null);
});

test('timeline API pins the visible observation and rejects stale selection and invalid IDs', async t => {
  const db = new Ledger(':memory:', sources);
  db.record(capture(0));
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  registerInventory(app, db);
  const url = '/api/inventory/1/timeline?observationId=1';
  const response = await app.inject({ url });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.json(), db.timeline(1));
  assert.equal((await app.inject({ url: '/api/inventory/1/timeline' })).statusCode, 400);
  assert.equal((await app.inject({ url: '/api/inventory/2/timeline?observationId=1' })).statusCode, 404);
  db.record(capture(1));
  assert.equal((await app.inject({ url })).statusCode, 409);
});

test('long synthetic histories stop at the declared limit and leave earlier records pageable', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(capture(0, { price: 50 }));
  const event = capture(1);
  for (let i = 1; i <= 2048; i++) {
    event.id = String(i);
    event.startedMs = at + i * 1000;
    event.finishedMs = event.startedMs + 2;
    event.batches.get('shop')![0]!.fetchedAt = new Date(event.startedMs).toISOString();
    db.record(event);
  }
  const report = db.timeline(1, event.finishedMs)!;
  assert.equal(report.boundary, 'history_limit');
  assert.equal(report.considered, 2048);
  assert.equal(report.verified, 2048);
  assert.equal(report.priceChangedMs.ask, null);
  assert.equal(db.history(1, { until: at }).items[0]!.data.price.amount, 50);
});

test('older snapshots without variant metadata preserve readable history while stopping comparisons', t => {
  const dir = mkdtempSync(join(tmpdir(), 'scout-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'inventory.sqlite');
  const db = new Ledger(path, sources);
  try {
    db.record(capture(0));
    db.record(capture(1, { price: 90 }));
    const legacy = new DatabaseSync(path);
    try {
      legacy.exec("UPDATE observations SET snapshot=json_remove(snapshot, '$.flags', '$.specs') WHERE id=1");
    } finally { legacy.close(); }
    assert.equal(db.timeline(1)!.boundary, 'new_series');
    assert.equal(db.timeline(1)!.priceChangedMs.ask, null);
    assert.equal(db.history(1).items.length, 2);
  } finally { db.close(); }
});
