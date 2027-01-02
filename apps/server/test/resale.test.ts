import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/inventory/ledger.js';
import { prepareSecondary } from '../src/inventory/secondary.js';
import { prepareResale, reconcileResale } from '../src/inventory/resale/index.js';

const meta = {
  version:1, rights:'authorized-for-local-history', supplier:'training', region:'US', kind:'pc',
  source:'dell-outlet', host:'dell.com', observedAt:'2025-12-01T12:00:00Z',
};
const unit = {
  id:'pc_1', title:'Office desktop', url:'https://dell.com/pc_1', format:'fixed', price:120, currency:'USD',
  priceBasis:'unit', priceEvidence:'fixed-ask',
};
const pallet = {
  id:'pallet_1', title:'Mixed computer pallet', url:'https://bstock.com/pallet_1', format:'auction',
  priceBasis:'lot', priceEvidence:'reported-bid', currentBid:125, bids:2, currency:'USD', lotSize:3,
  manifest:[{ qty:1, line:'server', msrp:1200 },{ qty:2, line:'desktop', msrp:500 }],
};
const stock = { ...meta, source:'bstock', host:'bstock.com', offers:[pallet] };

test('a supplier-authorized resale file requires direct pricing evidence and consistent lot quantities', () => {
  assert.equal(prepareResale(stock).accepted,1);
  for (const patch of [{rights:''},{source:'govdeals'},{region:'CA'},{offers:[pallet,pallet]}])
    assert.throws(() => prepareResale({...stock,...patch}));
  for (const patch of [{priceEvidence:'retail-value'},{currentBid:undefined,msrp:2200},
    {bids:0},{priceBasis:'unit'},{lotSize:4},{manifest:[]},{url:pallet.url+'?token=x'}])
    assert.throws(() => prepareResale({...stock, offers:[{...pallet,...patch}]}));
  assert.throws(() => prepareResale({...meta, offers:[{...unit,priceEvidence:'msrp'}]}));
});

test('graded missing drives, mixed pallets and multi-module kits stay independent of condition and quantity', () => {
  const damaged = {...unit, grade:'Grade B', missingComponents:['storage'], damageNotes:'Screen crack', warrantyTerms:'90 days'};
  const file = prepareResale({...meta, offers:[damaged]});
  assert.deepEqual(file.metrics,{wholeLots:0,fixedUnits:1,knownGrades:1,excludedFromUnitComparison:1});
  assert.equal(file.run.batches.get(file.id)![0]!.conditionKnown,false);
  assert.deepEqual(file.evidence[0]!.missing,['storage']);
  assert.equal(file.evidence[0]!.warranty,'90 days');
  const mixed = prepareResale(stock);
  assert.equal(mixed.metrics.wholeLots,1);
  assert.equal(mixed.evidence[0]!.manifest?.length,2);
  assert.equal(mixed.run.batches.get(mixed.id)![0]!.price.amount,125);
  assert.doesNotMatch(JSON.stringify(mixed.evidence), /msrp/i);
  const ram = {...unit, title:'32GB DDR5 (2x16GB) kit', condition:'refurb_seller', kitModules:2, missingComponents:[]};
  const kits = prepareResale({...meta, kind:'part', category:'memory', offers:[ram]});
  assert.equal(kits.metrics.fixedUnits,1);
  assert.equal(kits.evidence[0]!.kitModules,2);
  assert.equal(kits.run.batches.get(kits.id)![0]!.lotSize,undefined);
  for (const patch of [{missingComponents:['storage','storage']},{grade:'name@private.org'}, {kitModules:2}])
    assert.throws(() => prepareResale({...meta, offers:[{...unit,...patch}]}));
  assert.throws(() => prepareResale({...stock, offers:[{...pallet,manifest:[{line:'a',qty:1},{line:'a',qty:2}]}]}));
});

test('review against an existing secondary import separates replay, backfill, supplier and conflicts', t => {
  const dir = mkdtempSync(join(tmpdir(),'resale-'));
  const path = join(dir,'db.sqlite');
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const input = {...meta,offers:[unit]};
  const original = prepareSecondary(input);
  const writer = new Ledger(path,new Set([original.id]));
  try { assert.equal(writer.record(original.run).observed,1); }
  finally { writer.close(); }
  const reader = new DatabaseSync(path,{readOnly:true});
  try {
    const review = (patch: object) => reconcileResale(reader,prepareResale({...input,...patch}));
    assert.equal(review({}).status,'replay');
    assert.equal(review({}).identical,1);
    assert.equal(review({offers:[{...unit,price:121}]}).status,'conflict');
    assert.equal(review({offers:[{...unit,id:'other'}]}).omitted,1);
    assert.equal(review({supplier:'other'}).newItems,1);
    assert.equal(review({observedAt:'2025-11-01T12:00:00Z'}).backfills,1);
    assert.equal(review({observedAt:'2025-11-01T12:00:00Z'}).proposedObservations,1);
  } finally { reader.close(); }
  const db = new Ledger(path,new Set([original.id]));
  try {
    assert.equal(db.record(prepareResale(input).run).observed,0);
    assert.equal(db.summary().observations,1);
  } finally { db.close(); }
});
