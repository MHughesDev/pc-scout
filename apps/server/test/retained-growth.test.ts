import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diversity, registry } from '../bench/retained-growth.mjs';

const source = {
  source: 'source-1', publisher: 'publisher-1', operator: 'operator-1', endpoint: 'endpoint-1',
  provider: 'provider-1', purpose: 'stock', region: 'US', approved: true,
};
const alternate = { ...source, source: 'source-2', provider: 'provider-2' };

test('repetition requires separate dates on each eligible route and groups aliases by independent dimension', () => {
  const routes = registry([source, alternate]);
  const a = { source: source.source, qualifies: true };
  const b = { source: alternate.source, qualifies: true };
  const one = { date: '2026-01-01', measured: true, checks: [a, b] };
  assert.equal(diversity(routes, [one, one]).recurring.source, 0);
  const two = { ...one, date: '2026-01-02' };
  assert.deepEqual(diversity(routes, [one, two]).recurring,
    { source: 2, publisher: 1, operator: 1, endpoint: 1, provider: 2 });
  assert.equal(diversity(routes, [one, { ...two, measured: false }]).recurring.publisher, 0);
});

test('reject unauthorized, ambiguous, duplicate and free-text route evidence', () => {
  for (const row of [{ ...alternate, approved: false }, { ...alternate, operator: 'operator-2' },
    { ...source, source: 'source-2' }, { ...alternate, provider: 'personal-name' }, { ...alternate, query: 'secret' }]) {
    assert.throws(() => registry([source, row]));
  }
});
