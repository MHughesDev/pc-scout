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

import { createMarket } from '../src/market/index.js';

test('a prior-only close has a source date and no stock claim or week-over-week effect', () => {
  const market = createMarket(null);
  const { coverage } = market.list();
  assert.deepEqual(coverage.closes, {
    unreported: 360, withheld: 55, priorOnly: 3202, confirmed: 6406, corrected: 4,
  });
  assert.equal(coverage.observations, 68376);
  assert.equal(coverage.shopCounts, 70189);
  assert.equal(coverage.physicalShopCounts, 20790);
  const first = market.history(2083, '2026-W41')!.weeks[0]!;
  assert.deepEqual(first.prior, { kind: 'priorOnly', date: '2026-10-04', cents: 45999 });
  assert.equal(first.shopBasis, 'includes-shipping');
  assert.equal(first.days.length, 7);
  assert.equal(first.days[6]!.cents, 43999);
  assert.equal(market.list({ week: '2026-W41', order: 'drop' }).total, 0);
  const gap = market.history(7123, '2026-W43')!.weeks[0]!;
  assert.deepEqual(gap.prior, { kind: 'priorOnly', date: '2026-10-18', cents: 9999 });
  assert.equal(market.list({ week: '2026-W43', q: 'STKY1000400' }).items.find(r => r.id === 7123)?.delta, null);
});

test('prior comparisons withhold revisions even across gaps, preserve original closes and retain shop basis', () => {
  const market = createMarket(null);
  for (const [id, week] of [[28840, '2026-W46'], [7886, '2026-W51']] as const) {
    const { prior } = market.history(id, week)!.weeks[0]!;
    assert.equal(prior.kind, 'withheld');
    assert.equal(prior.cents, null);
  }
  const [revised, original] = market.history(3928, '2026-W44')!.weeks;
  assert.deepEqual(revised!.prior, { kind: 'corrected', date: '2026-10-25', cents: 50999 });
  assert.equal(original!.days[6]!.cents, 57999);
  const kit = market.history(2721, '2026-W52')!.weeks[0]!;
  assert.equal(kit.shopBasis, 'physical');
  assert.deepEqual([kit.low30, kit.high30, kit.stocked30, kit.daysAtClose, kit.days[6]?.shops], [39999, 43999, 30, 21, 29]);
  assert.equal(kit.model, 'Pro Overclocking');
  assert.equal(kit.launchCents, null);
  assert.equal(kit.listCents, null);
});
