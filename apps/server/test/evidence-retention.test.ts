import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test, { type TestContext } from 'node:test';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { openDatabase } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';
import { compactHistory, forgetOffer } from '../src/inventory/maintenance.js';
import { sample } from './benchmark-fixture.js';
import { at, proof, quote, receipt, run, sources } from './valuation-fixture.js';

function files(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { live: join(root, 'live.sqlite'), copy: join(root, 'backup.sqlite'), restored: join(root, 'restored.sqlite') };
}

test('ordinary compaction protects quotes, procurement, estimates and paid settlements across backup and restore', t => {
  const { live, copy, restored } = files(t);
  const ledger = new Ledger(live, sources);
  try {
    for (let id = 1; id <= 7; id++) {
      ledger.record(run('r' + id, { externalId: 'kit', url: 'https://shop.merchant.org/item/kit' }, at + id));
    }
    ledger.benchmarks.record([sample()]);
    ledger.valuations.reserveFxRefresh(at);
    ledger.valuations.record({
      rates: [{ from: 'CAD', to: 'USD', asOf: at, source: 'official', rate: '0.80' }],
      quotes: [quote(2)],
      sales: [{ observationId: 3, amount: 85, currency: 'USD', verified: true, soldMs: at + 90, source: 'receipt', proof }],
      references: [
        { observationId: 4, kind: 'estimate', basis: 'estimated_unit', quantity: 1,
          unitAmount: 100, currency: 'USD', asOf: at, source: 'estimate' },
        { observationId: 5, kind: 'procurement', basis: 'awarded_unit', quantity: 2,
          unitAmount: 90, currency: 'USD', asOf: at, source: 'award' },
      ],
    }, at + 500, receipt);
  } finally { ledger.close(); }
  const db = openDatabase(live);
  const now = at + 120 * 86_400_000;
  try {
    assert.equal(compactHistory(db, 30, 100, undefined, now).selected, 1);
    assert.equal(compactHistory(db, 30, 100, () => {}, now).removed, 1);
    assert.deepEqual(db.prepare('SELECT id FROM observations ORDER BY id').all().map(r => r.id), [1, 2, 3, 4, 5, 7]);
  } finally { db.close(); }
  const report = backupInventory(live, copy);
  const expected = { valuation_quotes_v1: 1, valuation_sales_v1: 1, valuation_settlements_v1: 1,
    valuation_references_v1: 2, valuation_fx_v1: 1, valuation_live_fx_v1: 1, benchmarks_v1: 1 };
  for (const [table, n] of Object.entries(expected)) assert.equal(report.counts[table], n, table);
  assert.deepEqual(restoreInventory(copy, restored), report);
  const recovered = openDatabase(restored);
  try {
    assert.equal(recovered.prepare('SELECT digest FROM valuation_settlements_v1').get()?.digest, proof.sha256);
    assert.equal(forgetOffer(recovered, 1, 7, () => {}).samples, 6);
    for (const table of Object.keys(expected)) {
      const n = recovered.prepare('SELECT count(*) AS n FROM ' + table).get()?.n;
      assert.equal(n, table.includes('fx') ? 1 : 0, table);
    }
    assert.deepEqual(recovered.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { recovered.close(); }
});

test('inventory-only databases compact and round-trip without creating optional extension tables', t => {
  const { live, copy, restored } = files(t);
  const db = openDatabase(live);
  try { assert.equal(compactHistory(db, 1).selected, 0); } finally { db.close(); }
  const report = backupInventory(live, copy);
  assert.ok(!Object.keys(report.counts).some(k => k.startsWith('valuation_') || k === 'benchmarks_v1'));
  assert.deepEqual(restoreInventory(copy, restored), report);
});

test('a legacy sale without the settlement extension still pins its historical observation', t => {
  const { live, copy, restored } = files(t);
  const ledger = new Ledger(live, sources);
  try {
    for (let id = 1; id <= 4; id++) {
      ledger.record(run('legacy' + id, { externalId: 'kit', url: 'https://shop.merchant.org/item/kit' }, at + id));
    }
  } finally { ledger.close(); }
  const db = openDatabase(live);
  try {
    db.exec('DROP TABLE valuation_settlements_v1; DROP TABLE valuation_references_v1');
    db.prepare('INSERT INTO valuation_sales_v1 VALUES(2,1,?,90,?,?)').run(at + 90, 'USD', 'legacy');
    assert.equal(compactHistory(db, 1, 100, () => {}, at + 86_400_010).removed, 1);
    assert.deepEqual(db.prepare('SELECT id FROM observations ORDER BY id').all().map(r => r.id), [1, 2, 4]);
  } finally { db.close(); }
  const report = backupInventory(live, copy);
  assert.equal(report.counts.valuation_sales_v1, 1);
  assert.equal(report.counts.valuation_settlements_v1, undefined);
  assert.deepEqual(restoreInventory(copy, restored), report);
});
