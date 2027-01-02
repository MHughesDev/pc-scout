import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareNewegg } from '../src/inventory/newegg/prepare.js';

const scope = { source: 'newegg', supplier: 'test', host: 'www.newegg.com', region: 'US', currency: 'USD',
  kind: 'part', rights: 'collection-comparison-and-history', 'observed-at': '2026-12-01T12:00:00Z' };
const header = 'seller_id\tid\tsku\tmpn\ttitle\tlink\tprice\tshipping\tprice_basis\tminimum_order_quantity\n';
const row = 'seller_1\tN82E16800000000\tA321\tKIT-EX\tDDR5 32GB (2x16GB) memory kit\t' +
  'https://www.newegg.com/p/N82E16800000000\t100.00 USD\tUS:::4.99 USD\twhole_variant\t1\n';

test('two sellers can quote one kit, with SKU and item number retained independently', () => {
  const { rows } = prepareNewegg(scope, header + row + row.replace('seller_1', 'seller_2'));
  assert.deepEqual(rows.map(r => r.externalId), ['seller_1:N82E16800000000', 'seller_2:N82E16800000000']);
  assert.equal(rows[0].identifiers?.sku, 'A321');
  assert.equal(rows[0].price.amount, 100);
  assert.equal(rows[0].shipping.cost?.amount, 4.99);
});

test('scope, unselected items, ambiguous sellers and conditional pricing stop the complete snapshot', () => {
  for (const patch of [{ source:'newegg-ca' }, { currency:'CAD' }, { rights:'' }, { until:scope['observed-at'] }])
    assert.throws(() => prepareNewegg({ ...scope, ...patch }, header + row));
  for (const invalid of [row + row, row.replace('seller_1',''), row.replace('seller_1','a:b'),
    row.replace('seller_1','unknown'), row.replace('USD','CAD'), row.replace('/p/N82E16800000000','/family'),
    row.replace('/p/N82E16800000000','/p/N82E16800000001'), row.replace('whole_variant','per_module'),
    row.replace('US:::4.99 USD',''), row.replace('\t1\n','\t2\n'), row.replace('A321','')])
    assert.throws(() => prepareNewegg(scope, header + invalid));
});
