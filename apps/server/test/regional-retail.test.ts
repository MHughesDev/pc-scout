import assert from 'node:assert/strict';
import { test } from 'node:test';
import { regionalEdition, type Edition } from '../src/inventory/regional-retail/edition.js';

const markets = [
  ['canadacomputers','www.canadacomputers.com','CA','CAD','/en/parts/123/test.html'],
  ['scan-uk','www.scan.co.uk','GB','GBP','/products/test'],
  ['mindfactory','www.mindfactory.de','DE','EUR','/product_info.php/Test_123.html'],
  ['scorptec','www.scorptec.com.au','AU','AUD','/product/hardware/memory/123-test'],
];
function sample([source,host,region,currency,path]: string[], day = '01', amount = '100'): Edition {
  const scope = { source, host, region, currency, supplier:'lab', kind:'part', rights:'collection-comparison-and-history',
    'observed-at':'2026-12-'+day+'T10:00:00Z' };
  return { scope, rows:[{ sku:'001',mpn:'AB-1',title:'DDR5 32GB memory kit',link:'https://'+host+path,
    price:amount + (region === 'DE' ? ',99' : '.99'),tax:'included',basis:'fixed-variant' }] };
}
test('the four regional profiles preserve decimal amounts and tax treatment', () => {
  for (const market of markets) {
    const edition = sample(market);
    const data = regionalEdition(edition);
    assert.deepEqual([data.region, data.currency, data.facts[0].minor, data.facts[0].tax],
      [market[2],market[3],10099,'included']);
    for (const patch of [{ currency:'USD' }, { region:'US' }, { host:'example.com' }, { rights:'' }])
      assert.throws(() => regionalEdition({ ...edition, scope:{ ...edition.scope, ...patch } }));
    for (const patch of [{ link:'https://www.scan.co.uk/' },{ price:'1,000.00' },{ price:'123.123' },
      { price:market[2] === 'DE' ? '12.00' : '12,00' },{sku:''},{basis:'monthly'},{tax:'assumed'}])
      assert.throws(() => regionalEdition({ ...edition, rows:[{ ...edition.rows[0], ...patch }] }));
  }
});

import { regionalChange } from '../src/inventory/regional-retail/change.js';

test('reconciles two dated files per market, including withheld tax and cross-market collisions', () => {
  for (const market of markets) {
    const a = sample(market), b = sample(market,'02','98');
    const r = regionalChange(a,b);
    assert.deepEqual([r.changed,r.withheld,r.added,r.absent,r.additionalObservations], [1,0,0,0,1]);
    assert.equal(regionalChange(a,a).additionalObservations,0);
    assert.throws(() => regionalChange(b,a));
    assert.throws(() => regionalChange(a,sample(market,'01','95')));
    b.rows[0].tax = 'excluded';
    assert.equal(regionalChange(a,b).withheld,1);
    b.rows[0].tax = 'unknown';
    assert.equal(regionalChange(a,b).knownTax,0);
    b.rows[0].sku = '002';
    assert.equal(regionalChange(a,b).absent,1);
    assert.equal(regionalChange(a,b).added,1);
  }
  assert.throws(() => regionalChange(sample(markets[0]), sample(markets[1],'02')));
});
