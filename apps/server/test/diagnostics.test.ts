import assert from 'node:assert/strict';
import test from 'node:test';
import { defineProvider, providerFetch } from '@pc-scout/providers';
import { diagnose } from '../src/diagnostics.js';

test('diagnostics validate all switches before a request, even in live mode', async t => {
  const mode = process.env.PC_SCOUT_MODE;
  t.after(() => {
    if (mode === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = mode;
  });
  let calls = 0;
  let status = 403;
  let truncated = false;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response('sensitive-response', { status });
  });
  const provider = defineProvider({
    definition: {
      id: 'test', name: 'Test', kinds: ['part'], regions: ['US'], category: 'retailer',
      tier: 'T1', cost: 'free_open', nativeFacets: [], rateLimit: { rps: 100 },
    },
    async fetch(ctx) {
      await providerFetch('https://merchant.example.org/?token=private-value', {
        signal: ctx.signal, providerId: 'test', rps: 100, retries: 0,
      });
      if (truncated) ctx.progress?.({ phase: 'partial' });
      return [{ title: 'DDR5 RAM', price: 12, currency: 'USD', externalId: 'x', url: 'https://merchant.example.org/x' }];
    },
  });
  const check = (...args: string[]) => diagnose(args, [provider]);
  const id = '--provider=test';
  process.env.PC_SCOUT_MODE = 'fixtures';
  assert.deepEqual((await check(id)).totals, { unprobed: 1 });
  process.env.PC_SCOUT_MODE = 'live';
  assert.deepEqual((await check('--json')).totals, { unprobed: 1 });
  for (const argv of [[id, id], [id, '--force'], ['--provider='], ['--provider=secret']]) {
    await assert.rejects(check(...argv), /Invalid source selection/);
  }
  assert.equal(calls, 0);
  const failed = await check(id);
  assert.equal(failed.rows[0]!.reason, 'http_403');
  assert.doesNotMatch(JSON.stringify(failed), /private-value|sensitive-response/);
  status = 200;
  truncated = true;
  assert.deepEqual((await check(id)).totals, { partial: 1 });
  truncated = false;
  const result = await check('--json', id);
  assert.deepEqual(result.totals, { usable: 1 });
  assert.equal(calls, 3);
  assert.match(JSON.stringify(result), /"requests":1/);
  assert.match(JSON.stringify(result), /"sourceRows":1/);
});
