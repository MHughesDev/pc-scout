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
  id:'14', title:'Lot of 4 used desktops', url:'https://govdeals.com/asset/14', currency:'USD', country:'US',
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
