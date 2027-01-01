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
      requests: 3, cacheHits: 1, sourceRows: 7, duplicates: 1, capped: 1, extractionRejected: 2,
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
