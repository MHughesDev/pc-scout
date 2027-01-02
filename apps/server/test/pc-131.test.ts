import test from 'node:test';
import assert from 'node:assert/strict';
import { freeze, type Item, type Candidate, type Manifest } from '../bench/identity/holdout.js';

function item(id: string, provider: string, mpn: string): Item {
  return { id, provider, family: 'family-' + id, seller: 'seller-' + id, category: 'memory',
    title: 'DDR5 2x16GB', condition: 'new', evidence: { brand: 'Maker', mpn } };
}
const candidate = (i: number, same: boolean, frame: Candidate['frame'] = 'candidate'): Candidate => ({
  left: item('left-' + i, 'p1', 'KIT-' + i), right: item('right-' + i, 'p2', 'KIT-' + i + (same ? '' : '-R')),
  frame, retrieved: frame !== 'retrieval', split: 'holdout',
});
const manifest = (...rows: Candidate[]): Manifest => ({
  version: 1, source: 'generated', edition: 'test-v1', permitted: true, expires: Date.UTC(2040,0,1), seed: 'seed-v1', rows,
});

test('fixed sample by stratum rejects expired scope, reversed duplicates and development leakage', () => {
  const a = candidate(1, true), b = candidate(2, false), c = candidate(3, false, 'near_miss');
  const input = manifest(a,b,c);
  assert.equal(freeze(input, 1).sample.length, 2);
  assert.equal(freeze(input, 1).pin, freeze(input, 1).pin);
  assert.throws(() => freeze({ ...input, expires: 1 }));
  assert.throws(() => freeze(manifest(a, { ...a, left: a.right, right: a.left })));
  for (const key of ['family', 'seller'] as const) {
    const testRow = { ...b, left: { ...b.left, [key]: a.left[key] } };
    assert.throws(() => freeze(manifest({ ...a, split: 'development' }, testRow)));
  }
  assert.throws(() => freeze(manifest({ ...a, left: { ...a.left, title: 'unsafe@example.org' } })));
});

import { adjudicate, packets, type Frozen, type Panel } from '../bench/identity/holdout.js';
function judgments(set: Frozen): Panel {
  return { pin: set.pin, judgments: set.sample.flatMap(({ id, row }) =>
    ['judge-a', 'judge-b'].map(reviewer => ({ reviewer, pair: id, support: ['mpn'] as ['mpn'],
      outcome: row.left.evidence.mpn === row.right.evidence.mpn ? 'same' as const : 'different' as const }))) };
}

test('review packets hide predictions, seller IDs and retrieval with independent, pinned judgments', () => {
  const set = freeze(manifest(candidate(1,true), candidate(2,false), candidate(3,true,'retrieval')));
  const packet = JSON.stringify(packets(set));
  assert.doesNotMatch(packet, /provider|seller|family|retriev|holdout|predicted|judge/);
  const panel = judgments(set);
  assert.ok(adjudicate(set, panel).every(r => !r.unresolved));
  assert.throws(() => adjudicate(set, { ...panel, pin: 'different' }));
  assert.throws(() => adjudicate(set, { ...panel, judgments: panel.judgments.concat(panel.judgments[0]!) }));
  panel.judgments[0]!.support = ['gtin'];
  assert.throws(() => adjudicate(set, panel));
  panel.judgments[0]!.support = ['mpn'];
  panel.judgments[0]!.outcome = 'insufficient';
  panel.judgments.pop();
  const result = adjudicate(set, panel);
  assert.equal(result[0]!.unresolved, 'disagreed');
  assert.equal(result[2]!.unresolved, 'pending');
  assert.equal(result[0]!.label, null);
});
