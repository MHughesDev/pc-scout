import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';
import { prepareSecondary } from '../src/inventory/secondary.js';

const metadata = {
  version: 1, rights: 'authorized-for-local-history', observedAt: '2025-12-01T12:00:00Z',
  source: 'publicsurplus', supplier: 'county', host: 'www.publicsurplus.com', kind: 'pc', region: 'US',
};
const item = {
  id: '123', title: 'Desktops for repair', url: 'https://www.publicsurplus.com/sms/all/auction/view?auc=123&utm_source=private',
  currency: 'USD', format: 'auction', priceBasis: 'lot', currentBid: 80, bids: 4, reserveMet: false,
  endsAt: '2025-12-01T13:00:00Z', manifest: [{ qty: 2, msrp: 1200 }, { qty: 5, msrp: 900 }],
  condition: 'for_parts', damageNotes: 'No power', warrantyTerms: 'No warranty', sellerType: 'government',
  premiumPercent: 12.5, premium: 10, pickup: 'only', pickupTerms: 'By appointment', city: 'Joplin',
  subdivision: 'MO', country: 'US', stock: 1, sellerContact: 'private',
};
const snapshot = (offers: unknown[]) => prepareSecondary({ ...metadata, offers });

test('authorized observed lot is durable, replay-safe, labeled and never a fresh API check', t => {
  const { id, accepted, run } = snapshot([item]);
  assert.equal(accepted, 1);
  const ledger = new Ledger(':memory:', new Set([id]));
  t.after(() => ledger.close());
  assert.equal(ledger.record(run).observed, 1);
  assert.equal(ledger.record(run).status, 'replay');
  const row = ledger.inventory({}, run.finishedMs).items[0]!;
  assert.equal(row.lifecycle?.state, 'unknown');
  assert.equal(row.observedMs, Date.parse(metadata.observedAt));
  assert.equal(row.data.currentBid?.amount, 80);
  assert.equal(row.data.price.amount, 80);
  assert.equal(row.data.lotSize, 7);
  assert.equal(row.data.quantity, 1);
  assert.ok(row.data.flags.includes('lot'));
  assert.equal(row.data.sellerType, 'government');
  assert.equal(row.data.shipping, 'pickup');
  assert.equal(row.data.reserveMet, false);
  assert.equal(row.data.buyerPremiumPercent, 12.5);
  assert.equal(row.data.buyerPremium?.amount, 10);
  assert.equal(row.data.warrantyTerms, 'No warranty');
  assert.equal(row.data.pickupTerms, 'By appointment');
  assert.equal(row.data.city, 'Joplin');
  assert.ok(row.data.specs.kind === 'pc' && row.data.specs.faults?.includes('no_power'));
  assert.match(row.data.url, /auc=123$/);
  assert.doesNotMatch(JSON.stringify(row), /private|msrp/i);
  assert.equal(ledger.history(row.offerId, {}, Date.parse(item.endsAt)).items[0]?.lifecycle?.state, 'ended');
});

test('incomplete, conflicting, mislabeled or unsafe lots have no observation', () => {
  for (const patch of [
    { currentBid: undefined }, { currentBid: 0 }, { currentBid: 0.001 }, { priceBasis: 'unit' },
    { bids: 0 }, { openingBid: 5 }, { price: 90 }, { premium: -1 }, { premiumPercent: 101 },
    { endsAt: '2026-02-31T01:02:03Z' }, { endsAt: '2026-04-01' }, { stock: 0, availability: 'active' },
    { shipping: 0 }, { url: 'https://www.publicsurplus.com.attacker.org/test' },
    { pickupTerms: 'Email person@example.com' }, { manifest: [{ qty: 0 }] }, { lotSize: 8 },
  ]) assert.equal(snapshot([{ ...item, ...patch }]).accepted, 0, JSON.stringify(patch));
  assert.deepEqual(snapshot([item, item]).rejected, { duplicate: 2 });
  for (const patch of [{ rights: undefined }, { source: 'facebook-marketplace' },
    { source: 'not-a-source' }, { supplier: 'x@y.com' }, { observedAt: '2099-04-01T00:00:00Z' }]) {
    assert.throws(() => prepareSecondary({ ...metadata, ...patch, offers: [item] }));
  }
  const opening = snapshot([{ ...item, currentBid: undefined, openingBid: 20, bids: 0 }]);
  const row = opening.run.batches.get(opening.id)![0]!;
  assert.equal(row.auction?.currentBid, undefined);
  assert.equal(row.auction?.openingBid?.amount, 20);
});

test('supplier TSV uses observation time and never turns stock into a unit price', () => {
  const meta = { ...metadata, kind: 'part', category: 'storage', source: 'server-part-deals',
    host: 'serverpartdeals.com' };
  const feed = 'id\ttitle\tlink\tprice\tcondition\tavailability\tmultipack\n' +
    'a\t4TB SSD\thttps://serverpartdeals.com/products/test\t240 USD\trefurbished\tout_of_stock\t4';
  const prepared = prepareSecondary(meta, feed);
  assert.equal(prepared.accepted, 1);
  const row = prepared.run.batches.get(prepared.id)![0]!;
  assert.equal(row.price.amount, 240);
  assert.equal(row.lotSize, 4);
  assert.equal(row.availability, 'unavailable');
  assert.equal(row.fetchedAt, '2025-12-01T12:00:00.000Z');
  assert.notEqual(prepared.id, prepareSecondary({ ...meta, supplier: 'another' }, feed).id);
});
