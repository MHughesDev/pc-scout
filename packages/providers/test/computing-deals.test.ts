import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SearchContext } from '@pc-scout/core';
import { defaultRegistry, providerReadiness, startProviderQuality } from '../src/index.js';
import { computingDeals } from '../src/catalog/ozbargain.js';

const ctx: SearchContext = {
  query: { mode: 'part', category: 'memory', q: 'DDR5' },
  now: () => Date.parse('2027-01-01T12:00:00Z'), log() {}, limit: 30, budgetMs: 1000,
  signal: new AbortController().signal,
};
const row = (title = 'DDR5 32GB RAM Kit $123.50 Delivered @ Example', extra = '', attrs = '') =>
  '<item><title>' + title + '</title><link>https://www.ozbargain.com.au/node/12</link>' +
  '<description>Private text</description><pubDate>Fri, 01 Jan 2027 11:00:00 +0000</pubDate>' +
  '<ozb:meta ' + attrs + '/>' + extra + '</item>';
const feed = (...items: string[]) =>
  '<rss xmlns:ozb="https://www.ozbargain.com.au"><channel>' + items.join('') + '</channel></rss>';

test('Australian computing posts keep AUD, stable references and a real expiry without inferring delivery or stock', () => {
  const item = row(undefined, '', 'expiry="2027-01-02T05:00:00+11:00"');
  const quality = startProviderQuality();
  const list = quality.run(() => computingDeals(feed(item, item), ctx));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0]!.price, { amount: 123.5, currency: 'AUD' });
  assert.equal(list[0]!.endsAt, '2027-01-02T05:00:00+11:00');
  assert.equal(list[0]!.externalId, '12');
  assert.equal(list[0]!.freeShipping, undefined);
  assert.equal(list[0]!.availability, undefined);
  assert.doesNotMatch(JSON.stringify(list), /Private text/);
  assert.equal(quality.snapshot().duplicates, 1);
  assert.deepEqual(computingDeals(feed(item), { ...ctx, query: { mode: 'pc' } }), []);
});

test('expired posts, wrong currencies, accessories, conflicting amounts and stale or restricted deals are excluded', () => {
  const excluded = [row(undefined, '<ozb:title-msg type="expired">out of stock</ozb:title-msg>'),
    row(undefined, '', 'expiry="2027-01-01T11:00:00Z"'), row(undefined, '', 'expiry="invalid"'),
    row().replace('01 Jan 2027', '01 Jan 2028'), row().replace('01 Jan 2027', '25 Dec 2026'),
    row().replace('www.ozbargain.com.au', 'untrusted.invalid'),
    row('Laptop with DDR5 RAM $399'), row('Gaming Mouse $100'), row('DDR5 RAM US$100'),
    row('DDR5 RAM $100 + $20'), row('DDR5 RAM save $20'), row('DDR5 RAM $20/month'),
    row('DDR5 RAM $20 with code'), row('[Prime] DDR5 RAM $100'), row('DDR5 RAM $95–100')];
  assert.deepEqual(computingDeals(feed(...excluded), ctx), []);
  assert.throws(() => computingDeals('<html/>', ctx));
  assert.throws(() => computingDeals('<!DOCTYPE rss>' + feed(row()), ctx));
});

test('no unscoped marketplace request and no fallback from blocked syndication routes', async t => {
  const old = { ...process.env };
  t.after(() => {
    for (const key of ['PC_SCOUT_MODE', 'MELI_ACCESS_TOKEN', 'PC_SCOUT_MLA_APPROVAL']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected'); });
  process.env.PC_SCOUT_MODE = 'live';
  process.env.MELI_ACCESS_TOKEN = 'mock-token';
  delete process.env.PC_SCOUT_MLA_APPROVAL;
  for (const id of ['mercadolibre-ar', 'slickdeals-computers', 'hotukdeals', 'dealnews']) {
    const provider = defaultRegistry.get(id)!;
    assert.notEqual(providerReadiness(provider), 'ready');
    assert.equal(provider.supports(ctx.query), false);
    assert.equal((await provider.probe!(ctx.signal)).ok, false);
  }
  assert.equal(network.mock.callCount(), 0);
});
