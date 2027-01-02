import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Ledger } from '../src/inventory/ledger.js';
import { prepareMunicipal, readMunicipal, reviewMunicipal } from '../src/inventory/municipal/index.js';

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

test('same lot at two venues survives extensions, withdrawal, reopening and duplicate editions', t => {
  const offer = {...lot, assetRef:'agency_3', endsOn:'2025-04-03', premiumPercent:12};
  const first = prepareMunicipal({...batch, offers:[offer]});
  const change = (edits: object) => prepareMunicipal({...batch, observedAt:'2025-04-02T00:00:00Z',
    offers:[{...offer, endsOn:'2025-04-04', ...edits}]});
  const second = change({availability:'removed'});
  const third = prepareMunicipal({...batch,source:'municibid', host:'municibid.com',
    offers:[{...offer, url:'https://municibid.com/lot/14', endsOn:undefined, openingBid:undefined,
      currentBid:120,bids:1}]});
  const stats = reviewMunicipal([second,first,first,third]);
  assert.equal(stats.uniqueVenueLots,2);
  assert.equal(stats.suspectedGroups,1);
  assert.equal(stats.byVenue.govdeals!.extensions,1);
  assert.equal(stats.byVenue.govdeals!.withdrawn,1);
  assert.equal(stats.byVenue.govdeals!.replays,1);
  assert.equal(stats.byVenue.municibid!.missingClose,1);
  assert.equal(stats.byVenue.municibid!.bids,1);
  assert.equal(stats.byVenue.municibid!.premiums,1);
  assert.throws(() => reviewMunicipal([second,change({premiumPercent:3})]), /conflicting/);
  assert.throws(() => reviewMunicipal([first,change({assetRef:'another'})]), /reused/);
  const dir = mkdtempSync(join(tmpdir(),'municipal-'));
  const open = () => new Ledger(join(dir,'demo.sqlite'), new Set([first.id,third.id]));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const writer = open();
  try { for (const file of [second,third,first]) assert.equal(writer.record(file.run).observed,1); }
  finally { writer.close(); }
  const db = open();
  try {
    assert.equal(db.record(first.run).observed,0);
    assert.equal(db.inventory({}).items.length,2);
    const row = db.inventory({provider:first.id}).items[0]!;
    assert.equal(row.data.endsOn,'2025-04-04');
    assert.equal(row.data.availability,'removed');
    assert.equal(row.data.currentBid,undefined);
    assert.equal(row.data.openingBid?.amount,100);
    assert.notEqual(row.lifecycle?.state,'verified_active');
  } finally { db.close(); }
});
