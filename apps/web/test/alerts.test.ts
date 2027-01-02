import assert from 'node:assert/strict';
import test from 'node:test';
import { reasonLabel, evidenceLabel, timeInput, utcMinutes } from '../src/lib/alerts.js';

test('midnight remains a valid quiet-hours boundary and empty inputs disable it', () => {
  assert.equal(utcMinutes(''), null);
  assert.equal(timeInput(null), '');
  for (const m of [0, 1, 415, 1439]) assert.equal(utcMinutes(timeInput(m)), m);
});

test('never present a withdrawn or superseded historical notice as currently available', () => {
  assert.match(evidenceLabel({ evidence: 'explicit_removal', superseded: true }), /removed/i);
  assert.match(evidenceLabel({ evidence: 'explicit_active', superseded: true }), /historical/i);
  assert.match(evidenceLabel({ evidence: 'expired_window', superseded: false }), /stale/i);
  assert.match(evidenceLabel({ evidence: 'missing_signal', superseded: false }), /unknown/i);
});

test('suppression distinguishes explicit discontinuation, ordinary stock loss and unknown reasons', () => {
  assert.match(evidenceLabel({ evidence: 'explicit_discontinuation', superseded: true }), /discontinued/i);
  assert.match(reasonLabel('zero_quantity'), /zero quantity/i);
  assert.match(reasonLabel('explicit_unavailability'), /unavailable/i);
  assert.match(reasonLabel('identity_corrected'), /catalog/i);
  assert.match(reasonLabel('deadline_changed'), /end time changed/i);
  for (const key of ['unknown', '__proto__', 'constructor']) assert.equal(reasonLabel(key), 'Eligibility unconfirmed');
});
