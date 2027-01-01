import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { compactHistory, forgetOffer } from '../src/inventory/maintenance.js';

const now = Date.UTC(2026, 11, 31);
const day = 86_400_000;
const apply = () => {};

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-retention-'));
  const path = join(dir, 'test.sqlite');
  const ledger = new Ledger(path, new Set(['first', 'second']));
  const db = openDatabase(path);
  t.after(() => {
    db.close();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function add(id: string, age: number, source = 'first', gtin = '036000291452') {
    const price = 100 + age;
    const ms = now - age * day;
    const listing = normalizeListing({
      externalId: 'item', url: 'https://store.merchant.org/item', title: 'DDR5 2x16GB UDIMM', category: 'memory',
      price, identifiers: { upc: gtin },
    }, { provider: { id: source, tier: 'T1', name: source, region: 'US' }, kind: 'part' })!;
    listing.fetchedAt = new Date(ms).toISOString();
    return ledger.record({
      id, mode: 'live', kind: 'part', startedMs: ms, finishedMs: ms + 1, outcome: 'completed',
      providers: [{ providerId: source, name: source, state: 'done', tier: 'T1', cost: 'free_open',
        pages: 1, fetched: 1, kept: 1, elapsedMs: 1 }],
      batches: new Map([[source, [listing]]]),
    });
  }
  return { db, ledger, add, path };
}

test('compaction previews, rolls back an interruption, resumes in bounded batches and pins evidence', (t) => {
  const { db, ledger, add } = fixture(t);
  for (const age of [50, 49, 48, 47, 45, 3]) add('day-' + age, age);
  const compact = (limit: number) => compactHistory(db, 45, limit, apply, now);
  assert.throws(() => compact(1001));
  assert.throws(() => compactHistory(db, -1, 1, apply, now));
  assert.equal(compactHistory(db, 45, 1, undefined, now).selected, 1);
  assert.equal(ledger.history(1).items.length, 6);
  db.exec(`CREATE TEMP TRIGGER stop_batch BEFORE DELETE ON observations WHEN OLD.id = 3
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
  assert.throws(() => compact(2), /interrupted/);
  assert.equal(ledger.history(1).items.length, 6);
  db.exec('DROP TRIGGER stop_batch');
  assert.equal(compact(1).removed, 1);
  assert.equal(compact(2).removed, 2);
  assert.equal(compact(2).removed, 0);
  assert.deepEqual(ledger.history(1).items.map(row => row.data.price.amount), [103, 145, 150]);
  assert.equal(ledger.catalog.products()[0]!.observationId, 1);
  assert.equal(add('day-48', 48).status, 'replay');
  assert.equal(compactHistory(db, 1, 20, apply, now).removed, 1);
  assert.equal(ledger.inventory().items[0]!.data.price.amount, 103);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('forgetting an origin preserves independent offers and never reuses published IDs', (t) => {
  const { db, ledger, add } = fixture(t);
  add('one', 8);
  add('two', 7, 'second');
  assert.equal(forgetOffer(db, 1, 1).reanchored, 1);
  add('newer', 6);
  assert.throws(() => forgetOffer(db, 1, 1, apply), /changed/);
  assert.throws(() => forgetOffer(db, 1, 3, () => { throw new Error('changed during backup'); }));
  assert.equal(ledger.inventory().items.length, 2);
  assert.equal(forgetOffer(db, 1, 3, apply).samples, 2);
  assert.equal(ledger.history(1).items.length, 0);
  assert.equal(ledger.catalog.products()[0]!.observationId, 2);
  assert.equal(ledger.catalog.members(1).length, 1);
  assert.equal(ledger.history(2).items.length, 1);
  assert.equal(forgetOffer(db, 2, 2, apply).retired, 1);
  assert.equal(ledger.catalog.products().length, 0);
  assert.equal(ledger.inventory().items.length, 0);
  assert.equal(add('one', 8).status, 'replay');
  add('new-search', 1);
  const item = ledger.inventory().items[0]!;
  assert.ok(item.observationId > 3 && item.offerId > 2);
  assert.ok(ledger.catalog.products()[0]!.productId > 1);
  assert.ok(Number(ledger.catalog.decisions(item.offerId)[0]!.decisionId) > 2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('removal does not transfer an unsupported operator link or drop another seller', (t) => {
  const { db, ledger, add } = fixture(t);
  add('one', 3);
  add('unverified', 2, 'second', 'invalid');
  const other = ledger.catalog.review()[0]!;
  ledger.catalog.correct(other.offerId, other.decisionId, 1);
  const preview = forgetOffer(db, 1, 1);
  assert.equal(preview.heldForReview, 1);
  db.exec(`CREATE TEMP TRIGGER stop_job BEFORE DELETE ON offers BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
  assert.throws(() => forgetOffer(db, 1, 1, apply), /interrupted/);
  assert.equal(ledger.catalog.members(1).length, 2);
  db.exec('DROP TRIGGER stop_job');
  forgetOffer(db, 1, 1, apply);
  assert.equal(ledger.catalog.review()[0]!.reason, 'origin_removed');
  assert.equal(ledger.history(2).items.length, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('CLI defaults to preview, requires a new backup for changes and restores into an unused path', (t) => {
  const { ledger, add, path } = fixture(t);
  add('to-forget', 1);
  const copy = path + '.before';
  const restored = path + '.restored';
  const script = fileURLToPath(new URL('../src/inventory/maintenance-cli.ts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [
    ...process.execArgv.filter(a => a !== '--test'), script, ...args,
  ], { encoding: 'utf8', env: { ...process.env, PC_SCOUT_DB: path } });
  const dry = run('forget', '1', '1');
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).preview.applied, false);
  assert.equal(ledger.inventory().items.length, 1);
  assert.notEqual(run('forget', '1', '1', '--apply', path).status, 0);
  assert.equal(ledger.inventory().items.length, 1);
  const removed = run('forget', '1', '1', '--apply', copy);
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(ledger.inventory().items.length, 0);
  const restore = run('restore', copy, restored);
  assert.equal(restore.status, 0, restore.stderr);
  const check = new Ledger(restored, new Set());
  try {
    assert.equal(check.inventory().items.length, 1);
    assert.equal(check.history(1).items[0]!.data.price.amount, 101);
  } finally { check.close(); }
});
