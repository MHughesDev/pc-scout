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

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from '../src/inventory/ledger.js';
import { importNewegg } from '../src/inventory/newegg/import.js';

test('older files extend history after reopen, without refreshing or reassigning the item', t => {
  const folder = mkdtempSync(join(tmpdir(), 'newegg-'));
  t.after(() => rmSync(folder, { recursive:true, force:true }));
  const file = join(folder, 'source.tsv'), db = join(folder, 'history.sqlite');
  const run = (line: string, day: string, apply = true) => {
    writeFileSync(file, header + line);
    const args = Object.entries({...scope, 'observed-at':day+'T12:00:00Z'}).map(([k,v]) => '--'+k+'='+v);
    return importNewegg([file,...args,...(apply ? ['--apply'] : [])],db);
  };
  assert.equal(run(row, '2026-12-02', false).observed, 0);
  assert.equal(existsSync(db), false);
  assert.equal(run(row, '2026-12-02').observed, 1);
  assert.equal(run(row, '2026-12-02').observed, 0);
  assert.throws(() => run(row.replace('100.00','120.00'),'2026-12-02'), /conflicting_snapshot/);
  assert.throws(() => run(row.replace('A321','A322'),'2026-12-01'), /changed_variant/);
  assert.equal(run(row.replace('100.00','120.00'),'2026-12-01').observed, 1);
  const reopened = new Ledger(db, new Set());
  try {
    assert.equal(reopened.summary().offers, 1);
    const latest = reopened.inventory({}, Date.parse('2026-12-02T12:00:00Z')).items[0]!;
    assert.equal(latest.lifecycle?.state, 'unknown');
    assert.deepEqual(reopened.history(latest.offerId).items.map(r => r.data.price.amount), [100,120]);
    assert.equal(latest.data.shippingCost?.amount, 4.99);
  } finally { reopened.close(); }
});

import { compareBundledNewegg, compareNewegg } from '../src/inventory/newegg/overlap.js';

test('reconcile two dated CC BY reference editions by retailer ID alone', () => {
  const r = compareBundledNewegg();
  assert.deepEqual([r.day, r.catalogItems, r.excluded, r.rows, r.sharedItemDays, r.unmatched, r.unknowns],
    ['2027-01-01', 209, 1, 2, 1, 1, 0]);
  const item = 'N82E16820985406';
  const repeated = compareNewegg(r.day, [item, item, undefined], null);
  assert.deepEqual([repeated.sharedItemDays, repeated.candidateOfferOverlaps,
    repeated.unknowns, repeated.provenSellerQuotes], [1, 2, 1, 0]);
  assert.equal(compareNewegg('2026-12-31',[item], null).unknowns, 1);
});
