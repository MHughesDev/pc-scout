import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareResale } from '../src/inventory/resale/index.js';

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
