import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRetail, retailStatus } from '../src/catalog/retail-health.js';

test('unapproved and offline checks cannot generate a verification timestamp or disclose feed contents', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('should not run'); });
  const status = retailStatus('bestbuy', '{}');
  assert.equal(status.access, 'unconfigured');
  assert.equal(status.lastVerifiedAt, null);
  const blocked = await checkRetail('bestbuy', { source: 'probe' }, 'DDR5', '{}');
  assert.equal(blocked.outcome, 'blocked');
  assert.equal(blocked.checkedAt, null);
  const input = 'id,title,link,price,availability\np1,DDR5 private,https://www.memoryc.com/p/item,100 USD,in_stock';
  const report = await checkRetail('memoryc-us', { source: 'file', input }, 'DDR5', '{}');
  assert.equal(report.outcome, 'normalized');
  assert.equal(report.verification, 'unverified');
  assert.equal(report.checkedAt, null);
  assert.equal(report.requests, 0);
  assert.doesNotMatch(JSON.stringify(report), /private|memoryc\.com/);
  assert.equal((await checkRetail('memoryc-us', { source: 'file', input: 'broken' })).outcome, 'layout_error');
  assert.equal((await checkRetail('memoryc-us', { source: 'file', input: input.replace('in_stock', 'out_of_stock') })).outcome, 'unavailable');
  assert.equal(calls, 0);
});

test('health distinguishes a mismatched query and keeps whole computers out of memory results', async () => {
  const input = 'id,title,link,price,availability\np1,Gaming PC 32GB DDR5,https://www.memoryc.com/p/item,100 USD,in_stock';
  const report = await checkRetail('memoryc-us', { source: 'file', input, preview: true }, 'DDR5', '{}');
  assert.ok('offers' in report);
  assert.equal(report.offers?.[0]?.kind, 'pc');
  assert.equal(report.matchingMemory, 0);
  assert.equal((await checkRetail('memoryc-us', { source: 'file', input }, 'DDR3', '{}')).outcome, 'no_matches');
});
