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
