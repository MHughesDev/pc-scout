import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { RawListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { type Job, LEASE_MS } from '../src/saved/queue.js';
import { at, run } from './valuation-fixture.js';

const minute = 60_000;
const interval = 15 * minute;
const ebay = 'ebay-us', meli = 'mercadolibre-ar';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'scout-priority-'));
  const file = join(dir, 'inventory.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = () => {
    const db = new Ledger(file, new Set([ebay, meli]), new Map([['@ebay-us', 60], ['@mercadolibre-ar', 1]]));
    t.after(() => db.close());
    return db;
  };
  return { file, open };
}

function save(db: Ledger, q: string, now: number, includeProviders = [ebay]) {
  return db.saved.save({ name: q, enabled: true, intervalMinutes: 15,
    query: { mode: 'part', category: 'memory', q, includeProviders } }, undefined, now, () => 0);
}

function finish(db: Ledger, job: Job, time: number, patch: Partial<RawListing> = {}, cached = false) {
  const event = run(job.searchId, patch, time);
  const listing = event.batches.get('shop')![0]!;
  listing.provider.id = job.provider;
  event.batches = new Map([[job.provider, [listing]]]);
  event.providers[0]!.providerId = job.provider;
  if (cached) event.providers[0]!.quality!.cacheHits = 1;
  return db.queue.finish(job, event, 0, () => 0, new Set([job.provider + ':' + listing.externalId]));
}

test('eligible imminent auction takes priority after restart but cannot spend a second reservation or duplicate a window', t => {
  const { open } = fixture(t);
  const first = open();
  const cold = save(first, 'cold', at), hot = save(first, 'hot', at + 100);
  finish(first, first.queue.claim(at)!, at);
  const auction = { auction: { currentBid: 100, bids: 2, endsAt: new Date(at + 2 * interval) } };
  finish(first, first.queue.claim(at + 100)!, at + 100, auction);
  const db = open(), other = open();
  assert.equal(db.queue.claim(at + interval - 1), undefined);
  const now = at + interval + 100;
  const urgent = db.queue.claim(now)!;
  assert.equal(urgent.searchId, hot.id);
  const background = other.queue.claim(now)!;
  assert.equal(background.searchId, cold.id);
  const cap = { global: 1, source: 1 };
  assert.equal(db.queue.reserve(urgent, cap, now), 0);
  const until = other.queue.reserve(background, cap, now);
  assert.equal(until, now + 3600_000);
  other.queue.defer(background, now, until);
  const replacement = other.queue.claim(now + LEASE_MS)!;
  assert.equal(replacement.runId, urgent.runId);
  finish(other, replacement, now + LEASE_MS, auction);
  assert.throws(() => finish(db, urgent, now + LEASE_MS, auction), /Lease lost/);
  assert.equal(db.summary().observations, 3);
  // The deferred query's original wait survives the next window.
  assert.equal(db.queue.claim(now + interval)!.searchId, cold.id);
});

test('the shortest expired provider target wins within a search, without preempting unfinished retries', t => {
  const db = fixture(t).open();
  save(db, 'same search', at, [ebay, meli]);
  const initial = db.queue.claim(at)!;
  assert.equal(initial.provider, ebay);
  finish(db, initial, at);
  finish(db, db.queue.claim(at + 10)!, at + 10);
  const due = db.queue.claim(at + interval)!;
  assert.equal(due.provider, meli);
  db.queue.defer(due, at + interval, at + interval + minute);
  assert.equal(db.queue.claim(at + interval)!.provider, ebay);
});

test('observed price changes outrank a quiet watch but expire on an unchanged read', t => {
  const { open, file } = fixture(t);
  const db = open();
  const cold = save(db, 'cold', at), changed = save(db, 'change', at + 100);
  for (const time of [at, at + interval]) {
    finish(db, db.queue.claim(time)!, time);
    finish(db, db.queue.claim(time + 100)!, time + 100, { price: time === at ? 125 : 110 });
  }
  const now = at + 2 * interval + 100;
  const active = db.queue.claim(now)!;
  assert.equal(active.searchId, changed.id);
  finish(db, active, now, { price: 110 });
  const quiet = db.queue.claim(now + 5)!;
  assert.equal(quiet.searchId, cold.id);
  finish(db, quiet, now + 5);
  const check = new DatabaseSync(file, { readOnly: true });
  try {
    const previous = check.prepare('SELECT changed_ms FROM scheduled_priorities_v1 WHERE search_id=?');
    assert.equal(previous.get(changed.id)!.changed_ms, null);
    db.saved.pause(changed.id, changed.revision);
    assert.equal(previous.get(changed.id), undefined);
  } finally { check.close(); }
  assert.equal(db.queue.claim(now + interval + 5)!.searchId, cold.id);
});

test('cold work overdue by one interval wins even against an imminent close, and cached data cannot earn a boost', t => {
  for (const cached of [true, false]) {
    const db = new Ledger(':memory:', new Set([ebay]));
    t.after(() => db.close());
    const cold = save(db, 'cold', at);
    finish(db, db.queue.claim(at)!, at);
    const hotStart = at + (cached ? 100 : interval - 100);
    save(db, 'auction', hotStart);
    finish(db, db.queue.claim(hotStart)!, hotStart, { auction: { currentBid: 25, bids: 1,
      endsAt: new Date(at + 3 * interval) } }, cached);
    assert.equal(db.queue.claim(hotStart + interval + 100)!.searchId, cold.id);
  }
});

test('failed priority persistence rolls the ledger and checkpoint back together', t => {
  const { open, file } = fixture(t);
  const db = open();
  save(db, 'test', at);
  const job = db.queue.claim(at)!;
  const conn = new DatabaseSync(file);
  try {
    conn.exec(`CREATE TRIGGER reject_trigger BEFORE INSERT ON scheduled_priorities_v1
      BEGIN SELECT raise(ABORT, 'priority failure'); END`);
    assert.throws(() => finish(db, job, at), /priority failure/);
    assert.equal(db.summary().observations, 0);
    assert.equal(db.queue.owns(job, at), true);
    conn.exec('DROP TRIGGER reject_trigger');
    assert.equal(finish(db, job, at).observed, 1);
  } finally { conn.close(); }
});
