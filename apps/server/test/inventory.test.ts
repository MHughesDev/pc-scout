import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { normalizeListing } from '@pc-scout/core';
import type { Listing, ProviderRunStatus } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import type { CollectionRun } from '../src/inventory/ledger.js';
import { collectRun } from '../src/inventory/collect.js';

const known = new Set(['shop', 'second']);
const at = Date.UTC(2026, 0, 1);
const status: ProviderRunStatus = {
  providerId: 'shop', name: 'Shop', tier: 'T1', cost: 'free_open', state: 'done',
  pages: 1, elapsedMs: 25, fetched: 1, kept: 1,
};

function listing(ms: number, amount = 180, externalId = 'item-1', provider = 'shop'): Listing {
  const row = normalizeListing({
    title: 'DDR5 32GB (2x16GB) RAM kit', price: amount, externalId,
    url: 'https://store.merchant.org/products/ram?variant=123&token=omit-this-value#omit-this-value',
    category: 'memory', condition: 'New', shippingCost: 8,
    description: 'omit-this-value', seller: { name: 'omit-this-value' }, raw: { secret: 'omit-this-value' },
  }, { provider: { id: provider, name: provider, tier: 'T1' }, kind: 'part', keepRaw: true });
  assert.ok(row);
  return { ...row, fetchedAt: new Date(ms).toISOString() };
}

function run(id: string, rows: Listing[]): CollectionRun {
  return {
    id, startedMs: at, finishedMs: at + 8000, mode: 'live', kind: 'part', outcome: 'completed',
    providers: [{ ...status, fetched: rows.length }], batches: new Map([['shop', rows]]),
  };
}

test('reopen, replay, late delivery and redaction preserve the correct timeline', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-'));
  const file = join(dir, 'inventory.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const current = run('new', [listing(at + 1, 175)]);
  const first = new Ledger(file, known);
  try {
    assert.equal(first.record(current).observed, 1);
    assert.equal(first.record(run('old', [listing(at, 190)])).observed, 1);
  } finally { first.close(); }
  const reopened = new Ledger(file, known);
  try {
    assert.equal(reopened.record(current).status, 'replay');
    const inventory = reopened.inventory();
    assert.equal(inventory.items.length, 1);
    const item = inventory.items[0]!;
    assert.equal(item.data.price.amount, 175);
    assert.equal(item.data.delivered?.amount, 183);
    assert.match(item.data.url, /\?variant=123$/);
    assert.doesNotMatch(JSON.stringify(item), /omit-this-value/);
    const points = reopened.history(Number(item.offerId));
    assert.deepEqual(points.items.map(r => r.data.price.amount), [175, 190]);
    assert.equal(reopened.summary()?.runs, 2);
    assert.equal(reopened.summary()?.observations, 2);
  } finally { reopened.close(); }
});

test('demo, ineligible sources, synthetic links and duplicate pages cannot contaminate live inventory', (t) => {
  const db = new Ledger(':memory:', known);
  t.after(() => db.close());
  assert.equal(db.record({ ...run('demo', [listing(at)]), mode: 'fixtures' }).status, 'skipped');
  assert.equal(db.summary()?.runs, 0);
  const invalid = { ...listing(at), url: 'https://example-shop.invalid/item/1' };
  const wrong = listing(at, 100, 'B', 'other');
  const collected = run('one', [listing(at), invalid, wrong, listing(at)]);
  collected.providers.push({ ...status, providerId: 'unverified' });
  collected.batches.set('unverified', [listing(at, 120, 'C', 'unverified')]);
  assert.deepEqual(db.record(collected), { status: 'stored', observed: 1, rejected: 3 });
  assert.equal(db.recentRuns()[0]!.providers.find(x => x.provider === 'shop')?.repeated, 1);
  assert.equal(db.inventory().items.length, 1);
});

test('source scoped keys, tied timestamps, filters and cursor bounds', (t) => {
  const db = new Ledger(':memory:', known);
  t.after(() => db.close());
  const batch = run('a', [listing(at, 1, 'A'), listing(at, 2, 'B')]);
  batch.providers.push({ ...status, providerId: 'second' });
  batch.batches.set('second', [listing(at, 3, 'A', 'second')]);
  db.record(batch);
  db.record(run('b', [listing(at, 4, 'A')]));
  const first = db.inventory({ limit: 2 });
  assert.ok(first.next);
  const last = db.inventory({ limit: 2, before: first.next });
  assert.equal(last.next, null);
  assert.equal(new Set([...first.items, ...last.items].map(x => x.offerId)).size, 3);
  assert.equal(db.inventory({ provider: 'shop', q: 'ddr5', category: 'memory', condition: 'new', since: at }).items.length, 2);
  assert.equal(db.inventory({ q: '%' }).items.length, 0);
  assert.equal(db.inventory({ until: at - 1 }).items.length, 0);
  const id = Number(last.items[0]!.offerId);
  const latest = db.history(id, { limit: 1 });
  assert.equal(latest.items[0]!.data.price.amount, 4);
  assert.ok(latest.next);
  assert.equal(db.history(id, { before: latest.next }).items[0]!.data.price.amount, 1);
  assert.throws(() => db.inventory({ before: 'bad' }), RangeError);
  assert.throws(() => db.inventory({ limit: 500 }), RangeError);
});

test('bad transaction rolls back all rows, a subsequent retry is safe', (t) => {
  const db = new Ledger(':memory:', known);
  t.after(() => db.close());
  const item = run('try', [listing(at)]);
  assert.throws(() => db.record({ ...item, providers: [status, status] }));
  assert.equal(db.summary()?.offers, 0);
  assert.equal(db.summary()?.observations, 0);
  assert.equal(db.summary()?.runs, 0);
  assert.equal(db.record(item).observed, 1);
});

test('future schemas refuse downgrade', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'future.sqlite');
  const newer = new DatabaseSync(path);
  newer.exec('PRAGMA user_version = 999');
  newer.close();
  assert.throws(() => new Ledger(path, known), /Unsupported/);
});

test('terminal failure commits partial observations once and strips failure text', (t) => {
  const db = new Ledger(':memory:', known);
  t.after(() => db.close());
  const capture = collectRun(db, run('partial', []), () => assert.fail('unexpected failure'));
  capture({ type: 'provider.status', status: { ...status, state: 'timeout', error: 'omit-this-value' } });
  capture({ type: 'results.batch', providerId: 'shop', listings: [listing(at)] });
  const err = { type: 'search.error', message: 'omit-this-value', fatal: true } as const;
  assert.equal(capture(err)?.observed, 1);
  assert.equal(capture(err), undefined);
  assert.doesNotMatch(JSON.stringify(db.recentRuns()), /omit-this-value/);
  assert.equal(db.recentRuns()[0]?.providers[0]?.state, 'timeout');
});

test('a failed write is reported without throwing into the search stream', () => {
  let failures = 0;
  const capture = collectRun({ record() { throw new Error('omit-this-value'); } }, run('fail', []), () => failures++);
  assert.deepEqual(capture({ type: 'search.error', message: '', fatal: true }), { status: 'failed', observed: 0, rejected: 0 });
  assert.equal(failures, 1);
});

test('current title search follows tied updates and ignores delayed deliveries', (t) => {
  const db = new Ledger(':memory:', known);
  t.after(() => db.close());
  const send = (id: string, title: string, offset: number) =>
    db.record(run(id, [{ ...listing(at + offset), title }]));
  send('original', 'Original DDR5', 10);
  send('same-time', 'Updated 10%_Kit', 10);
  send('late', 'Older title', 0);
  send('middle', 'Intermediate title', 5);
  const { items } = db.inventory({ q: ' 10%_kIT ' });
  assert.equal(items.length, 1);
  assert.equal(items[0]!.data.title, 'Updated 10%_Kit');
  assert.equal(items[0]!.firstSeenMs, at);
  assert.equal(items[0]!.lastSeenMs, at + 10);
  assert.equal(db.inventory({ q: 'Older' }).items.length, 0);
  assert.equal(db.history(1, { q: 'OldER' }).items.length, 1);
  assert.equal(db.history(1, { q: 'Original' }).items.length, 1);
  assert.equal(db.catalog.decisions(1).length, 1);
});

test('repeated summaries are isolated and reflect local writes and commits by another connection', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-summary-'));
  const file = join(dir, 'inventory.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = new Ledger(file, known);
  const b = new Ledger(file, known);
  try {
    const summary = a.summary();
    summary.offers = 999;
    assert.equal(a.summary().offers, 0);
    b.record(run('first', [listing(at)]));
    assert.equal(a.summary().observations, 1);
    a.record(run('second', [listing(at + 1), listing(at, 100, 'other')]));
    assert.equal(a.summary().observations, 3);
    assert.equal(b.summary().offers, 2);
    assert.equal(b.history(1).items[0]!.observationId, 2);
    assert.equal(b.history(2).items[0]!.observationId, 3);
  } finally { a.close(); b.close(); }
});

test('retention checks use the offers foreign-key index', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-index-'));
  const file = join(dir, 'inventory.sqlite');
  try {
    new Ledger(file, known).close();
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA foreign_keys = ON');
      const plan = db.prepare('EXPLAIN QUERY PLAN DELETE FROM observations WHERE id = ?').all(1);
      assert.ok(plan.some(row => /SEARCH offers USING .*offers_latest/.test(String(row.detail))));
      assert.ok(!plan.some(row => /SCAN offers/.test(String(row.detail))));
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
