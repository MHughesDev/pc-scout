import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResponseCache } from '../src/runtime/cache.js';

test('large HTTP bodies cannot consume the cache or evict unrelated entries when oversized', () => {
  const cache = new ResponseCache(1000, 120);
  const response = { status: 200, text: 'a'.repeat(25) };
  cache.set('a', response);
  cache.set('b', response);
  assert.equal(cache.get('a'), undefined);
  assert.deepEqual(cache.get('b'), response);
  cache.set('c', { status: 200, text: 'a'.repeat(500) });
  assert.equal(cache.get('c'), undefined);
  assert.equal(cache.get('b'), response);
  cache.set('b', { status: 200, text: 'a'.repeat(500) });
  assert.equal(cache.get('b'), undefined);
});

test('replacement, zero TTL and FIFO eviction release both entry and byte budgets', () => {
  const cache = new ResponseCache(1000, 40, 2);
  cache.set('a', 'abcdef');
  cache.set('b', 'abcdef');
  cache.set('a', 'abcdef');
  assert.equal(cache.get('b'), 'abcdef');
  cache.set('c', 'abcdef');
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 'abcdef');
  cache.set('a', 'zero', 0);
  assert.equal(cache.get('a'), undefined);
  cache.set('d', 'abcdef');
  assert.equal(cache.get('c'), 'abcdef');
  assert.equal(cache.get('d'), 'abcdef');
  const disabled = new ResponseCache(1000, 0);
  disabled.set('x', 1);
  assert.equal(disabled.get('x'), undefined);
  assert.throws(() => new ResponseCache(1000, -1), RangeError);
});
