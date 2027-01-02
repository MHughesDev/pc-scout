import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { INVENTORY_SCHEMA_VERSION } from '../src/inventory/database.js';
import { inventoryExtensions } from '../src/inventory/extensions.js';
import { combinations, historical } from './fixtures/migration.js';

test('every historical DDL prefix supports the applicable extension and alert combinations', () => {
  for (let version = 0; version <= INVENTORY_SCHEMA_VERSION; version++) {
    for (const config of combinations(version)) {
      const db = new DatabaseSync(':memory:');
      try {
        historical(db, config);
        assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, version);
        assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
        assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
        const installed = inventoryExtensions(db, 'all');
        assert.equal(installed.includes('benchmarks_v1'), config.benchmarks);
        assert.equal(installed.includes('valuation_sales_v1'), config.valuation);
        if (version >= 8) assert.equal(!!db.prepare('SELECT 1 FROM alert_events').get(), config.alerts);
      } finally { db.close(); }
    }
  }
});

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../src/inventory/database.js';
import { planMigration } from '../src/inventory/migration-plan.js';

test('offline planner refuses low headroom, unsupported versions, unrelated files and live sidecars without writes', t => {
  const root = mkdtempSync(join(tmpdir(), 'migration-plan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'standalone #1.sqlite');
  const db = new DatabaseSync(file);
  historical(db, { version: 6, alerts: false, valuation: true, benchmarks: false });
  db.exec('PRAGMA journal_mode=WAL');
  db.close();
  const before = readFileSync(file);
  const plan = planMigration(file, 1000, '');
  assert.equal(plan.from, 6);
  assert.equal(plan.to, INVENTORY_SCHEMA_VERSION);
  assert.equal(plan.pending.length, INVENTORY_SCHEMA_VERSION - 6);
  assert.equal(plan.counts.offers, 1);
  assert.equal(plan.counts.valuation_fx_v1, 1);
  assert.equal(plan.counts.benchmarks_v1, undefined);
  assert.ok(!JSON.stringify(plan).includes(root));
  assert.throws(() => planMigration(file, Number.MAX_SAFE_INTEGER, ''), /Insufficient/);
  assert.throws(() => planMigration(file, -1, ''), /reserve/);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readdirSync(root).length, 1);
  writeFileSync(file + '-wal', 'unfinished');
  assert.throws(() => planMigration(file, 1, ''), /sidecars/);
  const unknown = join(root, 'unknown.sqlite');
  const other = new DatabaseSync(unknown);
  other.exec('CREATE TABLE unrelated(x TEXT)');
  other.close();
  assert.throws(() => planMigration(unknown, 1, ''), /Unversioned/);
  const newer = new DatabaseSync(unknown);
  newer.exec('PRAGMA user_version=999');
  newer.close();
  const unchanged = readFileSync(unknown);
  assert.throws(() => planMigration(unknown, 1, ''), /Unsupported/);
  assert.throws(() => openDatabase(unknown), /Unsupported/);
  assert.deepEqual(readFileSync(unknown), unchanged);
});
