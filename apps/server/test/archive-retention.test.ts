import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../src/inventory/database.js';
import { enrollInventory, publish, publishPaged } from '../src/inventory/archive.js';
import { rehearseQuarantine, retentionPreview, type RetentionReview } from '../src/inventory/archive-retention.js';

function scenario(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-holds-'));
  const old = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    if (old === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = old;
    rmSync(root, { recursive: true, force: true });
  });
  const db = join(root, 'db'), store = join(root, 'store');
  openDatabase(db).close();
  process.env.PC_SCOUT_ARCHIVE_WITNESS = join(root, 'witness');
  enrollInventory(db);
  mkdirSync(store, { mode: 0o700 });
  for (const dir of ['market/data','energy/data']) mkdirSync(join(root,dir), { recursive: true });
  const file = join(root, 'market/data/2026-W51.json');
  writeFileSync(file, 'held');
  writeFileSync(join(root, 'energy/data/manifest.json'), 'shared');
  const held = publishPaged(db, store, undefined, root);
  writeFileSync(file, 'retired');
  const retired = publish(db, store, undefined, root);
  const save = () => publishPaged(db, store, undefined, root);
  writeFileSync(file, 'current');
  const current = save();
  const now = Date.now();
  const review: RetentionReview = {
    dedicated: true, writersStopped: true, holdsReviewed: true, reviewedAt: now, graceMs: 1000,
    approved: current.id, held: [held.id], retired: [{ id: retired.id, retiredAt: now }],
  };
  return { store, review, now, save };
}

test('current, held, deferred and retired objects have disjoint byte totals across formats', t => {
  const { store, review, now } = scenario(t);
  const names = readdirSync(store);
  const first = retentionPreview(store, review, now);
  assert.ok(first.heldBytes > 0 && first.activeBytes > 0 && first.deferredBytes > 0);
  assert.equal(first.candidates, 0);
  const later = retentionPreview(store, review, now + 1000);
  assert.equal(later.candidates, 2);
  assert.equal(later.candidateBytes, first.deferredBytes);
  assert.equal(later.heldBytes, first.heldBytes);
  assert.equal(later.activeBytes, first.activeBytes);
  assert.notEqual(later.receipt, first.receipt);
  assert.deepEqual(readdirSync(store), names);
  assert.equal(JSON.stringify(later).includes(review.approved), false);
});

test('refuse shared or active stores, missing holds, uncertain files, stale and changed authority', t => {
  const { store, review, now, save } = scenario(t);
  for (const invalid of [{ dedicated: false }, { writersStopped: false }, { holdsReviewed: false },
    { held: [] }, { held: [review.approved] }, { held: undefined }, { graceMs: 0 }]) {
    assert.throws(() => retentionPreview(store, { ...review, ...invalid } as RetentionReview, now));
  }
  assert.throws(() => retentionPreview(store, review, now + 300_000));
  const extra = join(store, 'a'.repeat(64) + '.gz');
  writeFileSync(extra, 'unrelated', { mode: 0o600 });
  assert.throws(() => retentionPreview(store, review, now));
  rmSync(extra);
  save();
  assert.throws(() => retentionPreview(store, review, now));
});

test('synthetic-only application checks freshness, preserves current recovery and reverses all moves', t => {
  assert.throws(() => rehearseQuarantine({ authorizeSyntheticApply: false as true }));
  for (const fault of ['stale', 'changed'] as const) {
    assert.throws(() => rehearseQuarantine({ authorizeSyntheticApply: true, fault }));
  }
  for (const fault of [undefined, 'interrupt'] as const) {
    const report = rehearseQuarantine({ authorizeSyntheticApply: true, fault });
    t.diagnostic(JSON.stringify(report));
    assert.ok(report.quarantinedBytes > 0 && report.heldBytes > 0);
    assert.equal(report.quarantinedBytes, report.reversedBytes);
    assert.equal(report.recovered, true);
    assert.equal(report.candidateBytes > report.quarantinedBytes, fault === 'interrupt');
  }
});
