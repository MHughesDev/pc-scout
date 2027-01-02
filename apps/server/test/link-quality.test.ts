import assert from 'node:assert/strict';
import test from 'node:test';
import { labeledLinks, linkQuality, observeDecision } from '../src/inventory/link-quality.js';
import { Ledger } from '../src/inventory/ledger.js';
import { at, run, sources } from './valuation-fixture.js';

test('link coverage distinguishes ambiguous, vetoed, unmatched, manual and missing decisions', () => {
  const report = linkQuality();
  for (const reason of ['checked_gtin', 'manufacturer_mpn', 'operator_linked']) observeDecision(report, 4, reason, true);
  for (const reason of ['operator_removed', 'unconfirmed_alias', 'conflicting_aliases', 'operator_evidence_changed',
    'variant_conflict', 'invalid_gtin', 'insufficient_evidence', null]) observeDecision(report, 3, reason, false);
  assert.deepEqual(report.observed, { listings: 11, linked: 3, automatic: 2, manual: 1, dismissed: 1,
    ambiguous: 3, vetoed: 2, unmatched: 2, unresolved: 6, fields: { low: 0, medium: 0, high: 0 } });
  assert.equal(report.versions['4']!.linked, 3);
  assert.equal(report.versions['3']!.listings, 8);
});

test('conflicting kit revisions stay reviewable and corrections replace only the active decision', async t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  ledger.record(run('first'));
  ledger.record(run('different', { title: 'DDR5 2x16GB UDIMM Rev 1.1' }));
  const health = await ledger.measure(at + 5);
  const current = health.linkQuality;
  assert.equal(current.observed.listings, 2);
  assert.equal(current.observed.linked, health.linked);
  assert.equal(current.observed.vetoed, 1);
  assert.equal(current.observed.unresolved, 1);
  assert.deepEqual(current.observed.fields, health.confidence);
  const pending = ledger.catalog.review()[0]!;
  assert.equal(pending.reason, 'variant_conflict');
  ledger.catalog.correct(pending.offerId, pending.decisionId, null);
  const dismissed = (await ledger.measure(at + 5)).linkQuality.observed;
  assert.deepEqual([dismissed.dismissed, dismissed.unresolved, dismissed.vetoed], [1, 0, 0]);
});

test('reviewed positives, harmful splits, incompatible joins and absent support have separate denominators', () => {
  const none = { linked: 0, separate: 0, review: 0 };
  const matrix = { same: { linked: 2, separate: 1, review: 1 }, incompatible: { linked: 1, separate: 1, review: 0 },
    insufficient: { linked: 1, separate: 0, review: 1 } };
  const result = labeledLinks(matrix);
  assert.deepEqual(result, { support: 8, positives: 4, negatives: 2, withheld: 2, falseJoins: 1, falseSplits: 1,
    missed: 2, unsupportedJoins: 1, abstentions: 2, precision: 2 / 3, recall: .5 });
  for (const sparse of [{ ...matrix, same: none }, { ...matrix, incompatible: none }]) {
    const sample = labeledLinks(sparse);
    assert.deepEqual([sample.precision, sample.recall], [null, null]);
  }
});

test('pinned synthetic evaluation never populates a clean inventory or substitutes for reviewed field labels', async t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  const report = await ledger.measure(at);
  assert.equal(report.listings + report.products + report.observations, 0);
  const { synthetic, field } = report.linkQuality;
  assert.equal(field, null);
  assert.equal(synthetic.suite, 'pc85.synthetic.v1');
  const [overall, ...groups] = synthetic.groups;
  for (const direction of ['forward', 'reversed'] as const) {
    const view = overall![direction];
    assert.equal(groups.reduce((sum, r) => sum + r[direction].support, 0), view.support);
    assert.deepEqual([view.support, view.positives, view.negatives, view.withheld, view.abstentions], [169, 22, 115, 32, 147]);
    assert.equal(view.falseJoins + view.falseSplits + view.missed, 0);
  }
  assert.equal(overall!.disagreements, 0);
});
