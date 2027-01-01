import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Ledger } from '../src/inventory/ledger.js';
import { localProofs } from '../src/valuation/proof.js';
import { at, proof, receipt, run, sources } from './valuation-fixture.js';

const sale = { observationId: 1, amount: 85, currency: 'USD', verified: true as const,
  source: 'merchant.test', soldMs: at + 100, proof };
const line = { kind: 'procurement' as const, basis: 'awarded_unit' as const, observationId: 1,
  source: 'award.test', quantity: 2, unitAmount: 41, currency: 'USD', asOf: at };

test('local private proof, attestation and reconciled order charges are all necessary', t => {
  const ledger = new Ledger(':memory:', sources);
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-proof-'));
  t.after(() => { ledger.close(); rmSync(dir, { recursive: true, force: true }); });
  ledger.record(run('one'));
  ledger.record(run('two'));
  const store = ledger.valuations;
  const read = localProofs(dir);
  const now = at + 500;
  assert.throws(() => store.record({ sales: [sale] }, now));
  assert.throws(() => store.record({ sales: [sale] }, now, read));
  assert.throws(() => read('../private'));
  writeFileSync(join(dir, proof.sha256 + '.proof'), Buffer.from('Unrelated test document'));
  assert.throws(() => store.record({ sales: [sale] }, now, read));
  writeFileSync(join(dir, proof.sha256 + '.proof'), receipt());
  assert.throws(() => store.record({ sales: [{ ...sale, proof: undefined! }] }, now, read));
  for (const patch of [{ paidMinor: 9201 }, { paidMinor: 9199 }, { quantity: 0 }, { premium: -1 },
    { settledMs: at + 501 }, { settledMs: at }, { shipping: { min: 5, max: 6 } }, { kind: 'winning_bid' as never }]) {
    assert.throws(() => store.record({ sales: [{ ...sale, proof: { ...proof, ...patch } }] }, now, read));
  }
  const other = { ...sale, source: 'other.test', observationId: 2 };
  assert.throws(() => store.record({ references: [line], sales: [sale, other] }, now, read));
  assert.deepEqual(store.record({ references: [line], sales: [sale] }, now, read), { references: 1, sales: 1, quotes: 0, rates: 0 });
  assert.throws(() => store.record({ sales: [other] }, now, read));
  assert.throws(() => store.record({ sales: [{ ...sale, proof: { ...proof, settledMs: now } }] }, now, read));
  assert.throws(() => store.record({ references: [{ ...line, source: sale.source }] }, now));
  assert.throws(() => store.record({ references: [{ ...line, source: 'estimate', kind: 'estimate' }] }, now));
});

test('mixed lots, uncertain product identities and incompatible currencies cannot be sold as comparable units', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  ledger.record(run('pallet', { isLot: true, lotSize: 10 }));
  ledger.record(run('unidentified', { identifiers: undefined }));
  ledger.record(run('other-money', { price: { amount: 42, currency: 'CAD' } }));
  for (const observationId of [1, 2, 3]) {
    assert.throws(() => ledger.valuations.record({ sales: [{ ...sale, observationId }] }, at + 500, receipt));
  }
  assert.throws(() => ledger.valuations.record({ references: [line] }));
});
