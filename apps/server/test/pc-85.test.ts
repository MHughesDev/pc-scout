import assert from 'node:assert/strict';
import test from 'node:test';
import { syntheticPairs } from '../bench/identity/pairs.js';

test('the versioned suite preserves PC-47 and distinguishes product from offer labels', () => {
  const rows = syntheticPairs();
  assert.deepEqual(rows, syntheticPairs());
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.equal(new Set(rows.map(r => JSON.stringify([r.left, r.right]))).size, rows.length);
  const controls = rows.filter(r => r.stratum === 'pc47');
  assert.equal(controls.length, 25);
  assert.equal(controls.filter(r => r.product === 'same').length, 6);
  assert.equal(rows.length - controls.length, 144);
  assert.ok(rows.some(r => r.product === 'same' && r.offer === 'distinct'));
  assert.ok(rows.every(r => r.offer !== 'same' || r.product === 'same'));
});

import { replay } from '../bench/identity/replay.js';

test('the ledger, exact groups and advisory edges assess the same sources in both orders', () => {
  const rows = syntheticPairs();
  const mirror = replay(rows.find(r => r.offer === 'same')!);
  assert.equal(mirror.orderDisagreement, false);
  assert.equal(mirror.reversed.catalog, 'linked');
  assert.equal(mirror.forward.grouped, true);
  const separate = replay(rows.find(r => r.rule === 'condition only')!);
  assert.equal(separate.forward.catalog, 'linked');
  assert.equal(separate.reversed.grouped, false);
  assert.equal(replay(rows.find(r => r.rule === 'same seller SKU only')!).forward.catalog, 'review');
  assert.throws(() => replay({ ...rows[0]!, left: { ...rows[0]!.left, url: 'https://example.org/' } }));
});

import { evaluation, summarize } from '../bench/identity/report.js';

test('both orders reject unsafe links and preserve PC-47 and exact-mirror coverage', () => {
  const report = evaluation();
  assert.equal(report.population, 'synthetic');
  assert.deepEqual(report.orderDisagreements, []);
  for (const direction of ['forward', 'reversed'] as const) {
    const controls = report.byStratum.pc47![direction];
    assert.equal(controls.product.same.linked, 6);
    assert.equal(controls.product.incompatible.linked, 0);
    assert.equal(controls.product.incompatible.review + controls.product.incompatible.separate, 19);
    const summary = report[direction];
    assert.equal(summary.support, 169);
    assert.equal(summary.falseLinks + summary.unsupportedLinks + summary.falseGroups + summary.unsupportedGroups, 0);
    assert.equal(summary.missedLinks + summary.missedGroups + summary.unsafeAdvisories, 0);
    assert.equal(summary.offer.same.linked, 8);
    assert.equal(summary.reviewShare, summary.abstentions / summary.support);
    assert.equal(Object.values(report.byRule).reduce((n, r) => n + r[direction].support, 0), 169);
  }
  assert.equal(summarize([], 'forward').reviewShare, null);
});

test('metrics count erroneous links, missed links, unsupported links and missed groups', () => {
  const rows = syntheticPairs(), positive = replay(rows[0]!);
  const negative = replay(rows.find(r => r.rule === 'individual stick')!);
  const result = summarize([{ ...positive, product: 'incompatible' }, { ...positive, product: 'insufficient' },
    { ...negative, product: 'same', offer: 'same' }], 'forward');
  assert.deepEqual([result.falseLinks, result.unsupportedLinks, result.missedLinks, result.missedGroups], [1, 1, 1, 1]);
});
