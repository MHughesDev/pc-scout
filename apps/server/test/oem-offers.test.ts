import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computerReferences, manufacturer } from '../src/inventory/oem-offers/manufacturers.js';

test('four manufacturer profiles have US references, independent of orderable offers', () => {
  const data = computerReferences();
  assert.deepEqual(data.map(r => [r.certificationIds,r.modelLabels]), [[153,148],[192,185],[489,462],[6,6]]);
  for (const row of data) assert.equal(manufacturer(row.source).region,'US');
  assert.throws(() => manufacturer('dell-outlet'));
});

import { oemEdition, type OemFile } from '../src/inventory/oem-offers/quote.js';

const now = Date.parse('2026-12-15');
const example = (): OemFile => ({
  source:'hp-us', host:'www.hp.com', region:'US', currency:'USD', supplier:'example',
  observedAt:'2026-12-01T00:00:00.000Z', rights:'collection-comparison-and-history', until:'2027-01-01T00:00:00.000Z',
  offers:[{ order:'ORDER#ABA',configuration:'C1', family:'test',type:'complete',total:'999.00',basis:'selected-total',
    validFrom:'2026-11-01T00:00:00.000Z',validUntil:'2026-12-10T00:00:00.000Z',
    selections:[
      {slot:'processor',component:'CPU',kind:'cpu',quantity:1},
      {slot:'ram',component:'DDR5-16',kind:'memory',quantity:2},
      {slot:'disk',component:'SSD-1000',kind:'storage',quantity:1},
      {slot:'supply',component:'PSU-750',kind:'power',quantity:1},
    ] }],
});

test('total belongs only to a selected BOM within the half-open quote interval', () => {
  const a = example();
  assert.equal(oemEdition(a,now).rows[0].cents,99900);
  assert.throws(() => oemEdition(a,Date.parse(a.until)));
  for (const patch of [{host:'www.dell.com'},{region:'CA'},{currency:'CAD'},{rights:'lookup'}])
    assert.throws(() => oemEdition({...a,...patch},now));
  const row = a.offers[0];
  for (const patch of [{basis:'starting'},{validUntil:a.observedAt},{validFrom:'2026-12-02T00:00:00.000Z'}])
    assert.equal(oemEdition({...a,offers:[{...row,...patch}]},now).rows[0].cents,null);
  assert.throws(() => oemEdition({...a,offers:[row,row]},now));
  row.selections.push(row.selections[0]);
  assert.throws(() => oemEdition(a,now));
  row.selections = row.selections.slice(0,1);
  assert.throws(() => oemEdition(a,now));
  row.type = 'barebones';
  assert.equal(oemEdition(a,now).rows[0].memory,false);
});

import { compareOem } from '../src/inventory/oem-offers/history.js';

test('regional suffixes, SSD and RAM changes cannot be labeled price drops', () => {
  const a = example(), b = example();
  b.observedAt = '2026-12-02T00:00:00.000Z';
  b.offers[0].total = '799.99';
  assert.equal(compareOem(a,b,now).changedPrice,1);
  assert.equal(compareOem(a,b,now).allThree,1);
  assert.equal(compareOem(a,a,now).addedEvidence,0);
  assert.throws(() => compareOem(b,a,now));
  assert.throws(() => compareOem(a,{...b,observedAt:a.observedAt},now));
  for (const index of [1,2]) {
    const changed = structuredClone(b);
    changed.offers[0].selections[index].quantity++;
    const result = compareOem(a,changed,now);
    assert.deepEqual([result.changedPrice,result.changedBom],[0,1]);
  }
  b.offers[0].order = 'ORDER#ABC';
  assert.equal(compareOem(a,b,now).reissued,1);
  assert.equal(compareOem(a,b,now).changedPrice,0);
});
