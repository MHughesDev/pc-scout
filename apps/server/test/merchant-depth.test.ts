import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSellers } from '../src/inventory/merchant-depth.js';

test('only recorded scopes identify a seller and cross-feed collapse requires explicit reviewed aliases', () => {
  const scoped = resolveSellers();
  assert.equal(scoped('one', null, 'same:1'), null);
  assert.equal(scoped('one', 1, 'bad%:1'), null);
  assert.equal(scoped('one', 1, 'no-seller'), null);
  assert.equal(scoped('one', 1, 'same:1')!.key, scoped('one', 1, 'same:2')!.key);
  assert.notEqual(scoped('one', 1, 'same:1')!.key, scoped('two', 1, 'same:1')!.key);
  assert.equal(scoped('direct', 0, 'item1')!.key, scoped('direct', 0, 'item2')!.key);
  const group = [{ provider: 'one', merchant: 'a:b' }, { provider: 'direct', merchant: null }];
  const linked = resolveSellers([group]);
  assert.equal(linked('one', 1, 'a%3Ab:1')!.key, linked('direct', 0, 'item')!.key);
  assert.notEqual(linked('one', 1, 'a%3Ab:1')!.key, linked('two', 1, 'a%3Ab:1')!.key);
  assert.throws(() => resolveSellers([group, group]), /overlapping/);
});
