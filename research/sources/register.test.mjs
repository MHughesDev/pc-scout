import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reconcile, review } from '../../scripts/source-register.mjs';

const asOf = '2027-01-01';
const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const snapshot = load('providers.json');
const fixture = {
  id: 'fictitious', original: 'https://example.org/data', copies: ['https://mirror.example.org/data'],
  family: 'retail', publisher: 'Fixture', ownership: 'clear', unit: 'model date',
  sample: 'Mock SKU', attribution: 'Fixture', rightsEvidence: 'https://example.org/license',
  license: 'CC-BY-4.0', method: 'Mock list', reviewed: asOf, expires: '2027-02-01',
  yield: 'unknown', cost: 'unknown', reliability: 'low', effort: 'low', next: 'Review only',
};
const evaluate = (delta, day = asOf) => review({ integrated: [], leads: [{ ...fixture, ...delta }] }, day);

test('all provider IDs map once and audit comparison detects changes, additions and removals', () => {
  const { providers, totals } = reconcile(snapshot);
  assert.equal(providers.length, 179);
  assert.deepEqual(totals, {needs_credentials:27,needs_grant:60,file_only:22,disabled:35,fixture_only:34,unprobed:1});
  const doctor = { mode: 'fixtures', targeted: false, rows: providers.map(({ id, state }) => ({ id, state })) };
  assert.ok(reconcile(snapshot, doctor).comparison.matched);
  assert.throws(() => reconcile(snapshot, { ...doctor, targeted: true }));
  assert.throws(() => reconcile(snapshot, { ...doctor, rows: [...doctor.rows, doctor.rows[0]] }));
  doctor.rows.pop();
  doctor.rows[0].state = 'unknown';
  doctor.rows.push({ id: 'private', state: 'unprobed' });
  assert.deepEqual(reconcile(snapshot, doctor).comparison,
    { matched: false, changed: ['ebay-us'], missing: ['amazon-renewed-paapi'], unknown: 1 });
  assert.throws(() => reconcile({ ...snapshot, groups: [...snapshot.groups, snapshot.groups[0]] }));
});

test('a mirror contributes no extra original, a repeated original or copy fails closed', () => {
  const result = evaluate({});
  assert.equal(result.mirrors, 1);
  assert.equal(result.originals, 1);
  assert.equal(result.ranked[0].disposition, 'review-scope');
  for (const original of [fixture.original + '/', ...fixture.copies]) {
    assert.throws(() => review({ integrated: [{ id: 'existing', original, audit: 'MARKET' }], leads: [fixture] }, asOf), /mirror/);
  }
  assert.throws(() => evaluate({ copies: ['https://user:password@example.org/secret'] }));
});

test('unknown license, ambiguous ownership and expired or future evidence are held', () => {
  for (const delta of [{ license: null }, { license: 'custom' }, { rightsEvidence: null }, { ownership: 'uncertain' }]) {
    const result = evaluate(delta);
    assert.equal(result.rightsGaps, 1);
    assert.equal(result.ranked[0].disposition, 'hold');
  }
  for (const date of ['2026-12-31','2027-02-01']) {
    assert.equal(evaluate({}, date).ranked[0].disposition, 'hold');
  }
  for (const key of ['publisher','original','unit','sample','attribution','method','reviewed','expires']) {
    assert.throws(() => evaluate({ [key]: '' }));
  }
  assert.throws(() => evaluate({ expires: '2027-02-29' }));
  assert.throws(() => evaluate({ expires: asOf }));
});

test('the pinned research roster separates coverage, aliases and research candidates', () => {
  const data = load('publications.json');
  const result = review(data, asOf);
  assert.equal(result.originals, result.integrated + result.leads);
  assert.equal(result.integrated, 32);
  assert.equal(result.mirrors, 2);
  assert.ok(result.leads >= 10 && result.families >= 5);
  assert.equal(result.staleOrFuture, 0);
  assert.equal(result.rightsGaps, 6);
  assert.equal(result.ranked.find(r => r.id === 'hardwaredeals-ram').disposition, 'hold');
  assert.equal(review(data, '2027-02-01').staleOrFuture, result.leads);
});
