import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { retailProfiles } from '@pc-scout/providers';
import { authenticate, bindings } from '../src/inventory/webhooks/contract.js';

const now = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (offset = 0) => new Date(now + offset).toISOString();
const path = '/v1/merchant/memoryc-us/warehouse/part';
const key = 'ab'.repeat(32);
const scope = {
  source: 'memoryc-us', supplier: 'warehouse', host: 'www.memoryc.com', region: 'US', currency: 'USD', kind: 'part',
  rights: 'collection-comparison-and-history', since: iso(-86_400_000), until: iso(86_400_000), key: 'PC_SCOUT_HOOK_KEY_A',
};
const env = (entries: unknown[] = [scope]) => ({
  PC_SCOUT_MERCHANT_HOOKS: JSON.stringify(entries), PC_SCOUT_HOOK_KEY_A: key,
});
const feed = Buffer.from('id,title,link,price,availability\n001,32GB DDR5 memory,https://www.memoryc.com/products/kit,110 USD,in_stock\n');
function signed(body = feed, observed = iso(-1000), sent = iso(), route = path, secret = key) {
  const signature = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update('pc-scout-v1\nPOST\n' + route + '\n' + sent + '\n' + observed + '\n').update(body).digest('hex');
  return { 'content-type': 'application/octet-stream', 'x-pc-observed-at': observed,
    'x-pc-sent-at': sent, 'x-pc-signature': 'v1=' + signature };
}

test('every merchant profile can be scoped, API-only profiles, reused keys and invalid scopes are refused', () => {
  let eligible = 0;
  for (const p of retailProfiles) {
    const config = env([{ ...scope, source: p.id, host: p.domain, currency: p.currency, region: p.region }]);
    if (p.routes.includes('merchant')) {
      assert.equal(bindings(config, now).size, 1);
      eligible++;
    } else assert.throws(() => bindings(config, now));
  }
  assert.equal(eligible, 57);
  for (const patch of [{ until: iso() }, { since: iso(1) }, { since: '2026-02-30T00:00:00.000Z' },
    { host: 'elsewhere.invalid' }, { region: 'GB' }, { currency: 'GBP' }, { kind: 'unknown' },
    { supplier: 'third/party' }, { rights: '' }, { extra: 42 }, { key: 'PATH' }]) {
    assert.throws(() => bindings(env([{ ...scope, ...patch }]), now));
  }
  assert.throws(() => bindings(env([scope, { ...scope, kind: 'pc' }]), now));
  assert.throws(() => bindings(env([scope, scope]), now));
  assert.throws(() => bindings({ ...env(), PC_SCOUT_HOOK_KEY_A: 'short' }, now));
});

test('signature binds bytes, route and both clocks, with a bounded delivery window', () => {
  const binding = bindings(env(), now).get(path)!;
  assert.equal(authenticate(binding, path, signed(), feed, now)?.observed, iso(-1000));
  assert.equal(authenticate(binding, path, signed(), feed, now + 300_001), undefined);
  assert.equal(authenticate(binding, path, signed(), Buffer.concat([feed, Buffer.from(' ')]), now), undefined);
  for (const h of [signed(feed, iso(1)), signed(feed, iso(-86_400_001)), signed(feed, iso(), iso(300_001)),
    signed(feed, iso(), iso(), '/other'), signed(feed, iso(), iso(), path, 'cd'.repeat(32)),
    { ...signed(), 'x-pc-sent-at': iso(1) }, { ...signed(), 'x-pc-observed-at': iso(-500) },
    { ...signed(), 'x-pc-signature': 'v1=xyz' }, {}]) {
    assert.equal(authenticate(binding, path, h, feed, now), undefined);
  }
});
