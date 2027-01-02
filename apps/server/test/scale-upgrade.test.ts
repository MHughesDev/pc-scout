import { dropTestTrends } from './fixtures/pre-trends.js';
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
      ${dropTestTrends}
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
      DROP INDEX offers_seen;
      CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC);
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

test('v9 title projection upgrades without touching samples or changing cursor, search or provider semantics', t => {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-v9-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'inventory.sqlite');
  const fixture = openDatabase(file);
  try {
    fixture.exec(`${dropTestTrends}
      DROP INDEX offers_seen;
      CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC);
      PRAGMA user_version=9;
      INSERT INTO runs VALUES ('r', 10, 10, 'completed', 'part', 4);
      INSERT INTO offers(id,provider,external_id,first_ms,last_ms,title_lower)
        VALUES (2,'x','abc',10,10,'100%_kit'),(9,'y','abc',10,10,'100%_kit'),(7,'x','def',10,10,'100x-kit');
      INSERT INTO observations(id,offer_id,run_id,observed_ms,title,kind,format,amount,currency,snapshot)
        SELECT id,id,'r',10,upper(title_lower),'part','fixed',90,'USD',
        '{"title":"kit","listingType":"fixed","availability":"unknown","price":{"amount":90,"currency":"USD"}}'
        FROM offers;
      UPDATE offers SET latest=id;`);
  } finally { fixture.close(); }
  const ledger = new Ledger(file, new Set(['x','y']));
  try {
    const first = ledger.inventory({ q: '%_KIT', limit: 1 });
    assert.equal(first.items[0]?.offerId, 9);
    assert.deepEqual(ledger.inventory({ q: '%_KIT', before: first.next! }).items.map(i => i.offerId), [2]);
    assert.deepEqual(ledger.inventory({ provider: 'x', q: 'KIT' }).items.map(i => i.offerId), [7,2]);
    assert.equal(ledger.history(7, { q: '%_kit' }).items.length, 0);
    assert.equal(ledger.summary()!.observations, 3);
  } finally { ledger.close(); }
  const check = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(check.prepare('PRAGMA index_info(offers_seen)').all().map(r => r.name), ['last_ms','id','title_lower']);
    const plan = check.prepare(`EXPLAIN QUERY PLAN SELECT id FROM offers
      WHERE (last_ms,id) < (?,?) AND instr(title_lower,lower(?))>0
      ORDER BY last_ms DESC,id DESC LIMIT 30`).all(10,9,'kit');
    assert.match(String(plan[0]?.detail), /SEARCH offers USING COVERING INDEX offers_seen/i);
    assert.equal(check.prepare('PRAGMA foreign_key_check').get(), undefined);
  } finally { check.close(); }
});
