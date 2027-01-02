import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger, writeProfile } from '../src/inventory/ledger.js';
import { run, sources } from './valuation-fixture.js';

test('opt-in write profile isolates the transaction and reveals no stored values', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    const event = run('private-run');
    const profile = writeProfile();
    const record = () => ledger.record(event, undefined, undefined, undefined, profile);
    assert.equal(record().observed, 1);
    assert.ok(profile.transactionMs >= profile.catalogMs + profile.projectionMs + profile.commitMs);
    assert.ok(Object.values(profile).every(ms => Number.isFinite(ms) && ms >= 0));
    assert.ok(profile.transactionMs > 0);
    const first = { ...profile };
    assert.equal(record().status, 'replay');
    assert.deepEqual(profile, first);
  } finally { ledger.close(); }
});
