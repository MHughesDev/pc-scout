import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { normalizeListing } from '@pc-scout/core';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';

const sources = new Set(['shop']);
const at = Date.UTC(2026, 0, 1);

function files(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir, live: join(dir, 'inventory.sqlite'), backup: join(dir, "operator's backup.sqlite"),
    restored: join(dir, 'restored.sqlite'),
  };
}

function run(id: string, ms: number, price: number): CollectionRun {
  const item = normalizeListing({
    title: 'DDR5 32GB memory', externalId: 'kit', category: 'memory', price,
    url: 'https://store.merchant.org/ram', identifiers: { upc: '036000291452' },
  }, { provider: { id: 'shop', name: 'Store', tier: 'T1' }, kind: 'part' });
  assert.ok(item);
  item.fetchedAt = new Date(ms).toISOString();
  return {
    id, kind: 'part', mode: 'live', startedMs: ms, finishedMs: ms + 1, outcome: 'completed',
    batches: new Map([['shop', [item]]]),
    providers: [{
      providerId: 'shop', name: 'Store', tier: 'T1', cost: 'free_open', state: 'done',
      fetched: 1, kept: 1, elapsedMs: 1, pages: 1, rawReceived: 1, rejected: 0,
      quality: {
        requests: 1, cacheHits: 0, sourceRows: 2, extractionRejected: 1, duplicates: 0, capped: 0,
        unavailable: 0, layoutErrors: 0, reasons: { missing_price: 1 },
      },
    }],
  };
}

function evidence(db: Ledger) {
  return {
    summary: db.summary(), inventory: db.inventory(), history: db.history(1), runs: db.recentRuns(),
    quality: db.quality(1, at + 100), products: db.catalog.products(), members: db.catalog.members(1),
    decisions: db.catalog.decisions(1), specs: db.catalog.specs.fields(1),
    reference: db.catalog.specs.reference('gpu', 'rtx-5090'),
  };
}

test('snapshot includes committed WAL, all price points, quality, source ledger and catalog evidence', (t) => {
  const { live, backup, restored } = files(t);
  const db = new Ledger(live, sources);
  try {
    db.record(run('first', at, 135));
    db.record(run('second', at + 10, 125));
    db.catalog.specs.attest(1, {
      field: 'memory.speedMTs', value: 4800, verifiedMs: at, confidence: 0.95,
      source: 'https://manufacturer.example/spec/kit', license: 'LicenseRef-TestFixture',
    });
    const before = evidence(db);
    assert.deepEqual(before.history.items.map((r) => r.data.price.amount), [125, 135]);
    assert.equal(before.quality.providers.length, 1);
    assert.equal(before.specs.length, 1);
    assert.ok(existsSync(live + '-wal'));

    const snapshot = backupInventory(live, backup);
    assert.equal(snapshot.counts.runs, 2);
    assert.equal(snapshot.counts.provider_runs, 2);
    assert.equal(snapshot.counts.provider_quality, 2);
    assert.equal(snapshot.counts.offers, 1);
    assert.equal(snapshot.counts.observations, 2);
    assert.equal(snapshot.counts.products, 1);
    assert.equal(snapshot.counts.product_specifications, 1);
    assert.deepEqual(evidence(db), before);
    const bytes = readFileSync(backup);
    db.record(run('later', at + 20, 110));
    assert.deepEqual(restoreInventory(backup, restored), snapshot);
    assert.deepEqual(readFileSync(backup), bytes);
    for (const file of [backup, restored]) {
      for (const suffix of ['-wal', '-shm', '-journal']) assert.ok(!existsSync(file + suffix));
    }
    const recovered = new Ledger(restored, sources);
    try {
      assert.deepEqual(evidence(recovered), before);
      assert.equal(recovered.record(run('second', at + 10, 125)).status, 'replay');
      assert.equal(recovered.record(run('recovered', at + 30, 105)).status, 'stored');
      assert.equal(db.inventory().items[0]?.data.price.amount, 110);
      assert.equal(recovered.inventory().items[0]?.data.price.amount, 105);
    } finally { recovered.close(); }
  } finally { db.close(); }
});

test('clean shutdown backup, existing files and orphaned SQLite sidecars never get overwritten', (t) => {
  const { dir, live, backup, restored } = files(t);
  new Ledger(live, sources).close();
  const original = readFileSync(live);
  backupInventory(live, backup);
  const saved = readFileSync(backup);
  assert.throws(() => backupInventory(live, backup), /already exists/);
  assert.throws(() => backupInventory(live, live), /already exists/);
  assert.throws(() => restoreInventory(backup, live), /already exists/);
  assert.throws(() => restoreInventory(backup, backup), /already exists/);
  assert.throws(() => backupInventory(live, restored + '-wal'), /sidecar/);
  assert.deepEqual(readFileSync(live), original);
  assert.deepEqual(readFileSync(backup), saved);

  for (const suffix of ['-wal', '-shm', '-journal']) {
    const path = join(dir, 'new' + suffix + '.sqlite');
    writeFileSync(path + suffix, 'untouched');
    assert.throws(() => backupInventory(live, path), /sidecar/);
    assert.throws(() => restoreInventory(backup, path), /sidecar/);
    assert.equal(readFileSync(path + suffix, 'utf8'), 'untouched');
    assert.equal(existsSync(path), false);
  }
  writeFileSync(backup + '-wal', 'untouched');
  assert.throws(() => restoreInventory(backup, restored), /sidecar/);
  assert.equal(readFileSync(backup + '-wal', 'utf8'), 'untouched');
  assert.equal(existsSync(restored), false);
});

test('invalid, missing, incompatible and foreign-key-broken snapshots never publish a destination', (t) => {
  const { dir, live, backup, restored } = files(t);
  assert.throws(() => backupInventory(live, backup));
  assert.equal(existsSync(live), false);
  const malformed = join(dir, 'malformed.sqlite');
  writeFileSync(malformed, 'not a database');
  assert.throws(() => restoreInventory(malformed, restored));
  new DatabaseSync(backup).close();
  assert.throws(() => restoreInventory(backup, restored), /schema/);
  new Ledger(live, sources).close();
  const corrupt = new DatabaseSync(live);
  try {
    corrupt.exec("PRAGMA foreign_keys = OFF; INSERT INTO product_keys(alias, product_id) VALUES ('orphan', 123)");
  } finally { corrupt.close(); }
  assert.throws(() => backupInventory(live, restored), /foreign key/);
  assert.equal(existsSync(restored), false);
  assert.equal(readdirSync(dir).some((name) => name.startsWith('.pc-scout-')), false);
});
