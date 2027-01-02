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
