import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runSearch } from '@pc-scout/engine';
import { ProviderRegistry, retailProvider } from '@pc-scout/providers';
import { collectRun } from '../src/inventory/collect.js';
import { Ledger } from '../src/inventory/ledger.js';

test('merchant variants survive grouping and ledger history with only public selectors retained', async t => {
  const mode = process.env.PC_SCOUT_MODE;
  process.env.PC_SCOUT_MODE = 'live';
  t.after(() => { if (mode === undefined) delete process.env.PC_SCOUT_MODE; else process.env.PC_SCOUT_MODE = mode; });
  const id = 'temu-us';
  const route = { route: 'merchant', path: '/parts.tsv', permission: 'collection-comparison-and-history',
    region: 'US', currency: 'USD', until: new Date(Date.now() + 120_000).toISOString() };
  const source = retailProvider(id, JSON.stringify({ [id]: route }));
  const registry = new ProviderRegistry([source]);
  const db = new Ledger(':memory:', new Set([id]));
  t.after(() => db.close());
  const body = ['id\tseller_id\ttitle\tprice\tlink\tavailability\tshipping',
    ...[16, 32].map(n => [n, 'merchant', n + 'GB DDR5 RAM', n * 3 + ' USD',
      'https://www.temu.com/goods.html?goods_id=001&variant=' + n + '&utm_source=omit-this',
      'in_stock', 'US:::5 USD'].join('\t')),
  ].join('\n');
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    new Response(url.endsWith('/robots.txt') ? 'User-agent: *\nAllow: /' : body));
  const record = collectRun(db, { id: 'retail-test', startedMs: Date.now(), kind: 'part', mode: 'live' },
    () => assert.fail('ledger failed'));
  const result = await runSearch({ registry, onEvent: record, query: { mode: 'part', q: 'DDR5', groupDuplicates: true } });
  assert.equal(result.totalKept, 2);
  const rows = db.inventory().items;
  assert.equal(rows.length, 2);
  for (const row of rows) {
    const point = db.history(Number(row.offerId)).items[0]!;
    const link = new URL(point.data.url);
    assert.equal(link.searchParams.get('goods_id'), '001');
    assert.equal(link.searchParams.get('variant'), String(point.data.price.amount / 3));
    assert.equal(point.data.delivered?.amount, point.data.price.amount + 5);
    assert.doesNotMatch(point.data.url, /omit-this/);
  }
});
