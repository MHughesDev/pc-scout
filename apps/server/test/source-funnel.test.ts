import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { capacity, eraseQuarantine, lifetimeMs, quarantine, quarantineWriter, reviewReplacement } from '../src/inventory/source-quarantine.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';
import { at, run, sources } from './valuation-fixture.js';

test('zero-match, partial, cache and duplicate outcomes use separate accounting and rollback with the run', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  const partial = run('partial');
  const first = partial.providers[0]!;
  Object.assign(first, { truncated: true, kept: 0, postFiltered: 1,
    display: { unique: 1, duplicateIds: 0, visible: 0, grouped: 0, omitted: 0 } });
  Object.assign(first.quality!, { requests: 3, successfulRequests: 2, retryRequests: 1 });
  ledger.record(partial);
  assert.equal(ledger.record(partial).status, 'replay');
  const cached = run('cached');
  cached.providers[0]!.quality!.cacheHits = 1;
  ledger.record(cached);
  assert.throws(() => ledger.record(run('rollback'), undefined, undefined, () => { throw Error('rollback'); }));
  const read = () => ledger.quality(1, at + 5).providers[0]!.current;
  const { funnel: f } = read();
  assert.deepEqual([read().attempts, read().observed, read().partial, f.httpMeasured, f.httpOk], [2, 1, 1, 3, 2]);
  assert.deepEqual([f.displaySupport, f.uniqueIds, f.visibleRows, f.completeNetwork, f.retries, f.cacheHolds], [1, 1, 0, 0, 1, 1]);
  assert.equal(f.extractionGap + f.normalizationGap + f.storageGap + f.displayGap!, 0);
  const mismatch = run('mismatch');
  mismatch.providers[0]!.display = { unique: 1, duplicateIds: 0, visible: 0, grouped: 0, omitted: 0 };
  ledger.record(mismatch);
  assert.equal(read().funnel.displayGap, 1);
  assert.equal(read().unreconciled, 1);
});

test('quarantine is transactional and bounded by expiry and count, with explicit reviewed file recovery', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'quality-reject-'));
  const path = join(folder, 'local.sqlite');
  const file = join(folder, 'source.csv');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const ledger = new Ledger(path, new Set(['memoryc-us']));
  const event = run('private-run');
  event.providers[0]!.providerId = 'memoryc-us';
  event.batches.clear();
  Object.assign(event.providers[0]!, { rawReceived: 0, fetched: 0, kept: 0 });
  Object.assign(event.providers[0]!.quality!, { extractionRejected: 1, reasons: { missing_id: 1, 'private-reason': 90 } });
  try {
    ledger.record(event);
    assert.equal(ledger.record(event).status, 'replay');
    assert.throws(() => ledger.record({ ...event, id: 'rollback' }, undefined, undefined, () => { throw Error('rollback'); }));
    assert.equal(ledger.summary().observations, 0);
  } finally { ledger.close(); }
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const notices = quarantine(db);
  assert.equal(notices.length, 1);
  assert.doesNotMatch(JSON.stringify(notices), /private|merchant.org/);
  const id = Number(notices[0]!.id);
  const args = [file, '--source=memoryc-us', '--supplier=offline', '--host=www.memoryc.com', '--region=US',
    '--currency=USD', '--kind=part', '--rights=collection-comparison-and-history', '--observed-at=2025-12-01T12:00:00Z', '--apply'];
  writeFileSync(file, 'id,title,link,price,availability\n001,32GB DDR5 memory,https://www.memoryc.com/products/kit,110 USD,in_stock\n');
  await assert.rejects(reviewReplacement(path, id, args, false), /reviewed/);
  await assert.rejects(reviewReplacement(path, id, args.map(a => a.startsWith('--rights=') ? '--rights=preview' : a), true), /permission/);
  assert.equal((await reviewReplacement(path, id, args, true)).observed, 1);
  assert.equal((await reviewReplacement(path, id, args, true)).observed, 0);
  assert.equal(eraseQuarantine(db, id), 1);
  await assert.rejects(reviewReplacement(path, id, args, true), /Unknown/);
  const add = quarantineWriter(db);
  db.exec('BEGIN');
  for (let i = 0; i < capacity + 10; i++) add(event.id, 'memoryc-us', { parse_drift: 1 }, at);
  db.exec('COMMIT');
  assert.equal(quarantine(db, at).length, capacity);
  assert.equal(quarantine(db, at + lifetimeMs).length, 0);
  assert.equal(eraseQuarantine(db, 'expired', at + lifetimeMs), capacity);
});
