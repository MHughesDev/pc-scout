import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { normalizeListing, type ProviderRunStatus } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';

const day = 86_400_000;
const now = 100 * day;
const sources = new Set(['shop']);

function example(id: string, ms = now): CollectionRun {
  const provider: ProviderRunStatus = {
    providerId: 'shop', name: 'Store', tier: 'T1', cost: 'free_open', state: 'done', elapsedMs: 4,
    pages: 2, rawReceived: 3, rejected: 1, fetched: 2, kept: 1, postFiltered: 0, truncated: true,
    quality: {
      requests: 3, cacheHits: 0, sourceRows: 7, duplicates: 1, capped: 1, extractionRejected: 2,
      unavailable: 0, layoutErrors: 0,
      reasons: { missing_id: 1, invalid_currency: 1, query_mismatch: 1 },
    },
  };
  const item = normalizeListing({
    externalId: 'a', title: 'DDR5 desktop RAM 32GB', price: 123, url: 'https://store.merchant.org/ram',
  }, { provider: { id: 'shop', name: 'Store', tier: 'T1' }, kind: 'part' });
  assert.ok(item);
  return {
    id, startedMs: ms - 4, finishedMs: ms, outcome: 'completed', mode: 'live', kind: 'part',
    providers: [provider], batches: new Map([['shop', [item, item]]]),
  };
}

test('store only allowlisted measurement codes and roll back metrics with a failed collection', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-measure-'));
  const file = join(dir, 'inventory.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Ledger(file, sources);
  try {
    const run = example('one');
    const status = run.providers[0]!;
    Object.assign(status.quality!.reasons, { 'payload-secret': 3, not_offer: 'secret-token' });
    status.error = 'sensitive-error';
    db.record(run);
    assert.equal(db.record(run).status, 'replay');
    db.record({ ...run, id: 'demo', mode: 'fixtures' });
    assert.throws(() => db.record({ ...run, id: 'failed', providers: [status, status] }));
    const old = example('legacy');
    delete old.providers[0]!.quality;
    db.record(old);
  } finally { db.close(); }
  const sql = new DatabaseSync(file);
  try {
    const rows = sql.prepare('SELECT * FROM provider_quality').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.unreconciled, 1);
    assert.equal(rows[0]!.run_id, 'one');
    assert.deepEqual(JSON.parse(String(rows[0]!.reasons)), { invalid_currency: 1, missing_id: 1, query_mismatch: 1 });
    assert.doesNotMatch(JSON.stringify(rows), /secret|sensitive/);
    assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { sql.close(); }
});

function withoutOffers(id: string, ms: number, failure: boolean) {
  const run = example(id, ms);
  run.batches.clear();
  const status = run.providers[0]!;
  status.state = failure ? 'error' : 'done';
  status.fetched = status.rawReceived = status.kept = status.rejected = 0;
  status.pages = failure ? 0 : 1;
  status.truncated = false;
  status.quality = {
    requests: 1, cacheHits: Number(!failure), sourceRows: 0, extractionRejected: 0, duplicates: 0,
    capped: 0, unavailable: 0, layoutErrors: failure ? 1 : 0, reasons: failure ? { unsupported_layout: 1 } : {},
  };
  return run;
}

test('adjacent windows separate empty from layout failure and reconcile losses at the correct stage', (t) => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  assert.deepEqual(db.quality().providers, []);
  assert.throws(() => db.quality(365), RangeError);
  db.record(example('future', now + 1));
  db.record(example('too-old', now - 2 * day));
  db.record(withoutOffers('prior', now - day, false));
  db.record(example('source', now - 3));
  db.record(withoutOffers('empty', now - 2, false));
  db.record(withoutOffers('failed', now, true));
  const report = db.quality(1, now);
  assert.equal(report.providers.length, 1);
  const { current: c, previous: p, lastSuccessMs, lastUsableMs } = report.providers[0]!;
  assert.equal(lastUsableMs, now - 3);
  assert.equal(lastSuccessMs, now - 2);
  assert.equal(p.attempts, 1);
  assert.equal(p.empty, 1);
  assert.equal(p.usableRuns, 0);
  assert.deepEqual(p.reasons, {});
  assert.equal(c.attempts, 3);
  assert.equal(c.usableRuns, 1);
  assert.equal(c.successes, 2);
  assert.equal(c.failures, 1);
  assert.equal(c.empty, 1);
  assert.equal(c.partial, 1);
  assert.equal(c.requests, 5);
  assert.equal(c.cacheHits, 1);
  assert.equal(c.layoutErrors, 1);
  assert.equal(c.reasons.unsupported_layout, 1);
  assert.equal(c.reasons.query_mismatch, 1);
  assert.equal(c.unreconciled, 0);
  assert.equal(c.sourceRows, 7);
  assert.equal(c.sourceRows, c.extractionRejected + c.duplicates + c.capped + c.rawReceived);
  assert.equal(c.rawReceived, c.rejected + c.normalized);
  assert.equal(c.normalized, c.observed + c.storageRejected + c.repeated);
  assert.equal(c.observed, 1);
  assert.equal(c.repeated, 1);
  assert.equal(db.quality(7, now).providers[0]!.current.attempts, 5);
  assert.equal(db.quality(1, now + day).providers[0]!.previous.attempts, 3);
});

test('a measured match requires complete, reconciled, uncached network evidence in the same run', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  for (const id of ['cached', 'unmeasured', 'partial', 'no-match', 'incomplete', 'unavailable', 'good']) {
    const run = example(id);
    const p = run.providers[0]!;
    p.truncated = id === 'partial';
    p.quality!.cacheHits = Number(id === 'cached');
    p.quality!.requests = Number(id !== 'unmeasured');
    if (id === 'no-match') p.kept = 0;
    if (id === 'unavailable') p.quality!.unavailable = 2;
    if (id === 'incomplete') run.outcome = 'error';
    db.record(run);
    assert.equal(db.quality(7, now).providers[0]!.current.networkMatches, Number(id === 'good'));
  }
});

test('source activity distinguishes cache, partial and empty runs without advancing the last network match', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const read = () => db.sourceActivity(now).measurements.get('shop')!;
  const match = example('match', now - 100);
  match.providers[0]!.truncated = false;
  db.record(match);
  assert.equal(read().lastOutcome, 'matched');
  const partial = example('partial', now - 90);
  db.record(partial);
  assert.equal(read().lastOutcome, 'partial');
  const cached = withoutOffers('cached', now - 80, false);
  db.record(cached);
  assert.equal(read().lastOutcome, 'cached');
  const empty = withoutOffers('empty', now - 70, false);
  empty.providers[0]!.quality!.cacheHits = 0;
  db.record(empty);
  assert.equal(read().lastOutcome, 'empty');
  const imported = example('import:authorized', now - 10);
  imported.mode = 'import';
  imported.providers[0]!.providerId = 'import-shop';
  delete imported.providers[0]!.quality;
  imported.batches.clear();
  assert.equal(db.record(imported).status, 'stored');
  const legacy = example('unmeasured', now);
  delete legacy.providers[0]!.quality;
  db.record(legacy);
  db.record({ ...match, id: 'fixture', mode: 'fixtures', finishedMs: now });
  assert.deepEqual(read(), {
    attempts: 4, requests: 8, matches: 1, failures: 0, observed: 2, cacheHits: 1,
    partial: 1, cached: 1, empty: 1, lastAttemptMs: now - 70, lastNetworkMatchMs: now - 100,
    lastOutcome: 'empty', lastCached: false, lastPartial: false,
  });
  assert.equal(db.sourceActivity(now).measurements.size, 1);
  assert.equal(read().matches, db.quality(7, now).providers[0]!.current.networkMatches);
});
