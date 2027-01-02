import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishedItems } from '../src/inventory/marketplace-files/profiles.js';

test('bundled retailer references remain separate from merchant exports', () => {
  const [amz, walmart, ...rest] = publishedItems();
  assert.deepEqual([amz.day, amz.assigned, amz.distinct], ['2027-01-01',118,117]);
  assert.deepEqual([walmart.assigned,walmart.distinct], [56,56]);
  assert.equal(rest.reduce((n,p) => n+p.assigned,0),0);
});

import { marketplaceEdition, type MarketplaceFile } from '../src/inventory/marketplace-files/edition.js';

const sample = (): MarketplaceFile => ({
  source:'amazon-us', supplier:'example', region:'US', rights:'collection-comparison-and-history',
  observedAt:'2026-12-01T00:00:00.000Z', until:'2027-01-01T00:00:00.000Z',
  rows:[{ seller:'s1',offer:'01',parent:'PARENT',child:'TEST000001',selected:'TEST000001',currency:'USD',
    link:'https://www.amazon.com/dp/TEST000001',minimum:1,basis:'fixed',price:'125.99' }],
});
const now = Date.parse('2026-12-10');
test('public seller and item IDs, region, minimum, rights and expiry bound fixed USD amounts', () => {
  const a = sample();
  a.rows.push({...a.rows[0],seller:'s2'});
  assert.equal(marketplaceEdition(a,now).accepted,2);
  assert.throws(() => marketplaceEdition(a,Date.parse(a.until)));
  for (const patch of [{seller:''},{seller:'anonymous'},{parent:'TEST000001'},{selected:'TEST000002'},
    {link:'https://www.amazon.com/dp/TEST000001?tag=bad'},{currency:'CAD'},{price:'1-100'},
    {minimum:0},{basis:'subscription'},{price:'0.00'},{seller:'s2'}])
    assert.throws(() => marketplaceEdition({...a,rows:[{...a.rows[0],...patch},a.rows[1]]},now));
});
test('country-bound product routes match only the selected US file profile', () => {
  for (const [source, path, parent] of [['walmart','www.walmart.com/ip/123456',false],
    ['aliexpress-us','www.aliexpress.com/item/123456.html',true],
    ['alibaba-us','www.alibaba.com/product-detail/test_123456.html',true],
    ['temu-us','www.temu.com/goods.html?goods_id=123456',true]]) {
    const a = sample();
    a.source = source;
    Object.assign(a.rows[0], { link:'https://'+path,selected:'123456',[parent?'parent':'child']:'123456' });
    assert.equal(marketplaceEdition(a,now).accepted,1);
  }
});
