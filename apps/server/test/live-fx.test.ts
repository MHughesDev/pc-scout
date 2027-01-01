import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { publishedRates, refreshRates } from '../src/fx.js';
import { Ledger } from '../src/inventory/ledger.js';
import { maxAgeMs } from '../src/valuation/inputs.js';

const at = Date.UTC(2027, 0, 1);
const hour = 3600_000;
const feed = {
  result: 'success', provider: 'https://www.exchangerate-api.com', base_code: 'USD',
  time_last_update_unix: at / 1000, rates: { USD: 1, CAD: 1.25, EUR: 0.85 },
};

test('wrong publication metadata cannot create rates, unsupported or imprecise quotes stay absent', () => {
  for (const patch of [
    { result: 'error' }, { provider: 'https://other.invalid' }, { base_code: 'EUR' },
    { rates: { USD: 2, CAD: 1 } }, { time_last_update_unix: at / 1000 + 1 },
    { time_last_update_unix: at / 1000 - 0.5 }, { time_last_update_unix: 0 },
    { rates: { USD: 1, CAD: 1.1234567890123, EUR: 0, GBP: -1, JPY: Infinity, invalid: 1 } },
  ]) assert.deepEqual(publishedRates({ ...feed, ...patch }, at), []);
});

test('startup attempts share durable hourly limits, recover offline and age out at publication time', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-live-fx-'));
  const file = join(dir, 'history.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: at });
  const calls: [string, RequestRedirect | undefined][] = [];
  let response = () => Response.json(feed);
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push([url, init.redirect]);
    return response();
  });
  const first = new Ledger(file, new Set());
  const other = new Ledger(file, new Set());
  try {
    await Promise.all([refreshRates(first.valuations), refreshRates(other.valuations)]);
    assert.deepEqual(calls, [['https://open.er-api.com/v6/latest/USD', 'error']]);
    assert.deepEqual(other.valuations.liveFx(at)?.rates, feed.rates);
  } finally { first.close(); other.close(); }

  const reopened = new Ledger(file, new Set());
  const inputs = reopened.valuations;
  try {
    await refreshRates(inputs);
    assert.equal(calls.length, 1);
    for (const refused of [
      () => { throw new Error('Offline'); },
      () => new Response(null, { status: 429 }),
      () => new Response(null, { status: 302 }),
      () => new Response('{"bad":', { headers: { 'Content-Type': 'application/json' } }),
      () => new Response(JSON.stringify(feed)),
      () => Response.json({ ...feed, padding: 'x'.repeat(65536) }),
      () => Response.json({ ...feed, rates: { USD: 1, CAD: 50 } }),
      () => Response.json({ ...feed, time_last_update_unix: at / 1000 + 86400, rates: { USD: 1, CAD: 9 } }),
      () => Response.json({ ...feed, time_last_update_unix: at / 1000 - 3600, rates: { USD: 1, CAD: 8 } }),
    ]) {
      const before = calls.length;
      response = refused;
      t.mock.timers.tick(hour);
      await refreshRates(inputs);
      assert.equal(calls.length, before + 1);
      assert.deepEqual(inputs.liveFx(Date.now()), { asOf: at, maxAgeMs, rates: feed.rates });
    }
    assert.equal(inputs.rate('USD', 'CAD', at - 1)?.rate, '8'); // Delayed evidence remains historical.
    t.mock.timers.tick(hour);
    const updated = Date.now();
    response = () => Response.json({ ...feed, time_last_update_unix: updated / 1000, rates: { USD: 1, CAD: 1.2 } });
    await refreshRates(inputs);
    assert.deepEqual(inputs.liveFx(updated)?.rates, { USD: 1, CAD: 1.2 }); // No stale EUR carried over.
    assert.equal(inputs.liveFx(updated + maxAgeMs)?.asOf, updated);
    assert.equal(inputs.liveFx(updated + maxAgeMs + 1), null);
    assert.equal(inputs.rate('USD', 'EUR', updated)?.rate, '0.85'); // Historical evidence stays accessible.
  } finally { reopened.close(); }
});
