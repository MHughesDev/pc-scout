import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedPolicy, grantFor, wireIdentity } from '@pc-scout/providers/wire-budget';
import { requestIdentity, withAdapter, withRequestGuard } from '../../../packages/providers/src/runtime/request-guard.js';

const policy = checkedPolicy({
  limits: { global: 10, provider: 5, host: 4, grant: 1 },
  routes: [
    { provider: 'sale', host: 'api.example', grant: 'test', channels: ['interactive', 'scheduled'] },
    { provider: 'weekly', host: 'raw.example', grant: 'test', channels: ['publication'] },
  ],
});

test('concurrent adapter scopes and shared grant labels omit secrets and reject unknown routes', async () => {
  const url = 'https://API.example/token?key=private';
  const lookup = async () => { await Promise.resolve(); return requestIdentity(url); };
  const [adHoc, other] = await Promise.all([
    withAdapter('sale', lookup),
    withAdapter('second', () => withRequestGuard(() => {}, lookup, undefined, undefined, 'scheduled')),
  ]);
  assert.deepEqual(adHoc, { channel: 'interactive', provider: 'sale', host: 'api.example' });
  assert.deepEqual(other, { channel: 'scheduled', provider: 'second', host: 'api.example' });
  assert.equal(grantFor(policy, adHoc), 'test');
  assert.equal(grantFor(policy, other), undefined);
  assert.equal(grantFor(policy, wireIdentity('publication', 'weekly', 'https://raw.example')), 'test');
  assert.equal(grantFor(policy, wireIdentity('interactive', 'weekly', 'https://raw.example')), undefined);
  assert.throws(() => requestIdentity(url), /scope/);
  assert.throws(() => wireIdentity('interactive', 'sale', 'https://secret@api.example'), /scope/);
  assert.throws(() => checkedPolicy({ ...policy, routes: [...policy.routes, ...policy.routes] }), /route/);
  assert.throws(() => checkedPolicy({ ...policy, limits: { ...policy.limits, host: 0 } }), /policy/);
});
