import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareMunicipal, readMunicipal } from '../src/inventory/municipal/index.js';

const meta = {
  version:1, rights:'authorized-for-local-history', source:'govdeals', supplier:'school', host:'govdeals.com',
  region:'US', kind:'pc', observedAt:'2025-04-01T00:00:00Z',
};
const lot = {
  id:'14', subdivision:'MO', title:'Lot of 4 used desktops', url:'https://govdeals.com/asset/14', currency:'USD', country:'US',
  format:'auction', priceBasis:'lot', openingBid:100, bids:0, sellerType:'government', availability:'active',
};
const batch = { ...meta, offers:[lot] };

test('licensed municipal files retain the PC-17 identity and exclude invalid or incomplete scopes', t => {
  const dir = mkdtempSync(join(tmpdir(),'municipal-'));
  const path = join(dir,'file.json');
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  writeFileSync(path, JSON.stringify(batch));
  assert.equal(readMunicipal(path).id, 'import-govdeals-us-school');
  writeFileSync(path, Buffer.alloc(5 * 1024 * 1024 + 1));
  assert.throws(() => readMunicipal(path));
  for (const patch of [{rights:''},{observedAt:'2099-01-01T00:00:00Z'},{host:'other.com'},
    {region:'CA'},{source:'hibid'}, {offers:[lot,lot]}, {offers:[]}]) {
    assert.throws(() => prepareMunicipal({...batch,...patch}));
  }
  for (const patch of [{url:lot.url+'?token=private'}, {sellerType:'private'}, {currency:'CAD'},
    {priceBasis:'unit'}, {format:'fixed'}, {bids:2}, {currentBid:100}]) {
    assert.throws(() => prepareMunicipal({...batch,offers:[{...lot,...patch}]}));
  }
});

test('day precision, opening asks, reserve and removal charges remain distinct', () => {
  const offer = {...lot, endsOn:'2025-04-03', reserveCents:12000, pickup:'only',
    pickupTerms:'Appointment for collection', removalCents:1200, premiumPercent:8};
  const review = prepareMunicipal({...batch,offers:[offer]});
  const facts = review.evidence[0]!;
  assert.equal(facts.opening, 100);
  assert.equal(facts.bid, undefined);
  assert.equal(facts.reserveMet, undefined);
  assert.equal(facts.removalCents, 1200);
  assert.equal(facts.jurisdiction, 'US-MO');
  assert.equal(facts.precision, 'day');
  assert.equal(review.run.batches.get(review.id)![0]!.endsOn, offer.endsOn);
  for (const patch of [{pickupTerms:undefined}, {removalCents:-1}, {reserveCents:0.3},
    {endsOn:'2025-02-29'}, {endsAt:'2025-04-03T00:00:00Z'}, {shipping:0},
    {openingBid:undefined, currentBid:110, bids:1, reserveMet:true},
    {availability:'removed',stock:1}]) {
    assert.throws(() => prepareMunicipal({...batch,offers:[{...offer,...patch}]}));
  }
});
