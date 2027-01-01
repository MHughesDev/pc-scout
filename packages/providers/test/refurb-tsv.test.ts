import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeListing } from '@pc-scout/core';
import { refurbTsv } from '../src/transports/refurb-tsv.js';

const host = 'refurb.example.org';
const start = Date.parse('2026-09-10T00:00:00Z');
const base = {
  id: 'R-10', title: 'Workstation', price: '250.00 USD', condition: 'refurbished',
  link: 'https://refurb.example.org/pc?variant=12&utm_source=mail#detail',
  availability: 'in_stock', sale_price: '', sale_price_effective_date: '', multipack: '',
  is_bundle: 'no', gtin: '00012345600012', mpn: 'Model-01', brand: 'Brand',
  description: '', expiration_date: '', installment: '', subscription_cost: '',
};
const header = Object.keys(base).join('\t');
const record = (row: Partial<typeof base>) => Object.values({ ...base, ...row }).join('\t');
const file = (...rows: Partial<typeof base>[]) => '\uFEFF' + [header, ...rows.map(record)].join('\r\n') + '\r\n';

test('supplier export preserves multipack total, stock, identifiers and quoted tabs without fetching URLs', t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request'); });
  const input = file(
    { title: '"Two 15"" laptops"', multipack: '2', description: '"Grade B\trefurbished\r\nwith chargers"' },
    { id: 'R-20', price: '799 CAD', availability: 'out_of_stock', condition: 'used', gtin: '00012345600013' },
  );
  const result = refurbTsv(input, host, start);
  assert.equal(result.rejected, 0);
  assert.equal(result.rows.length, 2);
  const [first, other] = result.rows;
  assert.equal(first?.title, 'Two 15" laptops');
  assert.equal(first?.description, 'Grade B refurbished with chargers');
  assert.equal(first?.url, 'https://refurb.example.org/pc?variant=12');
  assert.equal(first?.identifiers?.gtin, '00012345600012');
  assert.equal(first?.identifiers?.mpn, 'Model-01');
  assert.equal(first?.quantity, undefined);
  assert.equal(first?.availability, 'active');
  assert.equal(other?.availability, 'unavailable');
  assert.equal(other?.identifiers?.gtin, undefined);
  assert.equal(other?.currency, 'CAD');
  const listing = normalizeListing(first!, { kind: 'pc', provider: { id: 'refurb', name: 'Supplier', tier: 'T0' } });
  assert.equal(listing?.lotSize, 2);
  assert.equal(listing?.isLot, true);
  assert.equal(listing?.price.amount, 250);
  assert.equal(listing?.condition, 'refurb_seller');
  assert.equal(listing?.totalPrice, undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test('discount windows use observation time and require explicit time zones', () => {
  const input = file({ sale_price: '199 USD', sale_price_effective_date: '2026-09-10T02:00+0200 / 2026-09-11T00:00Z' });
  const current = refurbTsv(input, host, start).rows[0]!;
  assert.deepEqual(current.price, { amount: 199, currency: 'USD' });
  assert.deepEqual(current.originalPrice, { amount: 250, currency: 'USD' });
  for (const observed of [start - 1, start + 86_400_000]) {
    const regular = refurbTsv(input, host, observed).rows[0]!;
    assert.deepEqual(regular.price, { amount: 250, currency: 'USD' });
    assert.equal(regular.originalPrice, undefined);
  }
  assert.deepEqual(refurbTsv(file({ sale_price: '189.25 USD' }), host, start).rows[0]?.price,
    { amount: 189.25, currency: 'USD' });
  for (const period of ['2026-09-01T00:00/2026-09-30T00:00Z', '2026-02-31T00:00Z/2026-09-11T00:00Z',
    '2026-09-11T00:00Z/2026-09-10T00:00Z', 'invalid']) {
    assert.equal(refurbTsv(file({ sale_price: '40 USD', sale_price_effective_date: period }), host, start).rejected, 1);
  }
});

test('unsupported stock, bundles, recurring prices, conflicting IDs and unsafe links cannot become offers', () => {
  const invalid: Partial<typeof base>[] = [
    { id: 'dup' }, { id: 'dup', price: '100 USD' }, { condition: 'new' }, { condition: '' },
    { availability: 'preorder' }, { availability: 'backorder' }, { is_bundle: 'yes' },
    { title: 'Mixed lot of keyboards and mice' }, { multipack: '1.5' }, { multipack: '0' },
    { installment: '12:20 USD' }, { subscription_cost: 'month:12:10 USD' },
    { price: '1.239 USD' }, { price: '$100' }, { price: '100 ZZZ' }, { price: '0 USD' },
    { sale_price: '100 EUR' }, { sale_price: '251 USD' }, { expiration_date: '2026-09-10T00:00Z' },
    { link: 'https://refurb.example.org.invalid/pc' }, { link: 'https://u:secret@refurb.example.org/pc' },
    { link: 'https://refurb.example.org/pc?token=secret' }, { link: 'http://refurb.example.org/pc' },
  ];
  const rows = invalid.map((row, i) => ({ id: 'R' + i, ...row }));
  const result = refurbTsv(file(...rows, { id: 'ok' }) + 'short\trow', host, start);
  assert.deepEqual(result.rows.map(row => row.externalId), ['ok']);
  assert.equal(result.rejected, invalid.length + 1);
});

test('malformed exports fail as a unit and file, row and column limits apply', () => {
  for (const bad of ['', header + '\tid', header + '\n"unterminated', header + '\n"value"junk',
    header + '\n\0', header + '\textra'.repeat(256), header + '\n' + 'x\n'.repeat(5001), 'é'.repeat(3 * 1024 * 1024)]) {
    assert.throws(() => refurbTsv(bad, host, start));
  }
  assert.deepEqual(refurbTsv(header, host, start), { rows: [], rejected: 0 });
  assert.equal(refurbTsv(header + '\n' + 'bad\n'.repeat(5000), host, start).rejected, 5000);
  assert.throws(() => refurbTsv(file(base), host, NaN));
});
