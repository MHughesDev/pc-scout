import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { INVENTORY_SCHEMA_VERSION, openDatabase } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';

test('interrupted title backfill rolls back DDL, version and data, then a restored v6 copy upgrades', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-v6-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'before.sqlite');
  const backup = join(root, 'before-copy.sqlite');
  const recovered = join(root, 'recovered.sqlite');

  // Reconstruct the preceding schema in a private fixture, keeping saved-search tables.
  const original = openDatabase(path);
  try {
    original.exec(`
      DROP TABLE seller_scopes;
      DROP TABLE http_outcomes;
      DROP TABLE collection_events;
      DROP TABLE daily_storage;
      DROP TRIGGER alert_query_change;
      DROP TRIGGER alert_pause;
      DROP TABLE alert_events;
      DROP TABLE alert_watch;
      DROP TABLE alert_rules;
      DROP INDEX offers_latest;
      ALTER TABLE offers DROP COLUMN title_lower;
      PRAGMA user_version = 6;
      INSERT INTO runs VALUES ('first', 10, 20, 'completed', 'part', 3);
      INSERT INTO offers(id, provider, external_id, first_ms, last_ms) VALUES (42, 'fixture', 'kit', 10, 10);
      INSERT INTO observations(id, offer_id, run_id, observed_ms, title, kind, category, condition,
        format, amount, currency, snapshot)
        VALUES (50, 42, 'first', 10, 'Original Kit', 'part', 'memory', 'new', 'fixed', 90, 'USD',
                '{"title":"Original Kit","listingType":"fixed","availability":"unknown","price":{"amount":90,"currency":"USD"}}');
      UPDATE offers SET latest = 50 WHERE id = 42;
    `);
  } finally { original.close(); }
  const saved = backupInventory(path, backup);
  assert.equal(saved.schemaVersion, 6);
  const injectFailure = new DatabaseSync(path);
  try {
    injectFailure.exec(`CREATE TRIGGER stop_backfill BEFORE UPDATE ON offers
      BEGIN SELECT RAISE(ABORT, 'interrupted projection'); END`);
  } finally { injectFailure.close(); }
  assert.throws(() => openDatabase(path), /interrupted projection/);

  const check = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(check.prepare('PRAGMA user_version').get()!.user_version, 6);
    assert.equal(check.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'offers_latest'").get(), undefined);
    assert.ok(!check.prepare('PRAGMA table_info(offers)').all().some(r => r.name === 'title_lower'));
    assert.equal(check.prepare('SELECT latest FROM offers').get()!.latest, 50);
  } finally { check.close(); }

  assert.deepEqual(restoreInventory(backup, recovered), saved);
  const ledger = new Ledger(recovered, new Set(['fixture']));
  try {
    assert.equal(ledger.inventory({ q: 'original KIT' }).items[0]!.offerId, 42);
    assert.equal(ledger.history(42).items[0]!.data.price.amount, 90);
  } finally { ledger.close(); }
  const after = backupInventory(recovered, join(root, 'after.sqlite'));
  assert.equal(after.schemaVersion, INVENTORY_SCHEMA_VERSION);
  assert.equal(after.counts.observations, 1);
});
