import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWeeks } from '../src/market/refresh.mjs';
import { packWeek } from '../src/market/release.mjs';

test('twelve weekly releases retain source stock counts and price context separately from daily lows', () => {
  const { weeks } = loadWeeks(null);
  const contexts = weeks.flatMap(w => w.rows.map(row => w.depth![row[0]]!));
  assert.equal(contexts.length, 10027);
  assert.equal(contexts.flatMap(c => c.shops).filter(n => n !== null).length, 70189);
  assert.equal(contexts.filter(c => c.model !== null).length, 8568);
  assert.equal(contexts.filter(c => c.launchCents !== null).length, 2750);
  assert.equal(contexts.filter(c => c.listCents !== null).length, 25);
  assert.equal(contexts.filter(c => c.low30 !== null && c.high30 !== null).length, 956);
});

test('invalid context cannot attach to a release and absent context stays unknown', () => {
  const doc = {
    dataset: 'Pricify weekly PC hardware prices', license: 'CC BY 4.0', attribution: 'Pricify (pricify.ai)',
    currency: 'USD', timezone: 'America/New_York', week: '2026-W52', from: '2026-12-21', to: '2026-12-27',
    generated: '2026-12-28T06:53:34Z', site: 'cpu.live',
  };
  const daily = Array.from({ length: 7 }, (_, i) => ({
    date: '2026-12-' + (21 + i), retailers_in_stock: 1, low: 10, low_store: 'Example',
  }));
  const build = (changes = {}) => packWeek([{ ...doc, products: [{
    product_id: 1, category: 'cpu', maker: 'Lab', part_number: null, upc: null, name: 'Processor',
    url: 'https://cpu.live/test', daily, typical_price_end: 10, prev_week_close: null, week_close: 10, ...changes,
  }] }], 'b'.repeat(40));
  assert.deepEqual(build().depth[1].shops, Array(7).fill(null));
  for (const changed of [{ low_30d: 25, high_30d: 24 }, { low_30d: null, high_30d: 1 },
    { days_in_stock_30d: 31 }, { days_at_close: 0 }, { launch_price: 5, list_price: 6 },
    { daily: daily.map(d => ({ ...d, shops_in_stock: -1 })) }, { list_price: 0 }]) {
    assert.throws(() => build(changed), /Invalid Pricify/);
  }
});
