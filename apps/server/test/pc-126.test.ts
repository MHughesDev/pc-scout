import test from 'node:test';
import assert from 'node:assert/strict';
import { panelEvidence } from '../src/energy/panel-evidence.js';
test('PC-126 overlapping EPA dimensions and EDID codes never link products', () => {
  const {edid,epa,linkedProducts}=panelEvidence();
  assert.equal(linkedProducts,0);
  assert.equal(edid.groups,29015);
  assert.equal(edid.consistent+edid.unresolved,22048);
  assert.ok(edid.unresolved>=1249);
  assert.equal(epa.records,3027);
  assert.ok(epa.multipleGroups>0 && epa.multipleGroups<=epa.sharedShape && epa.sharedShape<=epa.comparable);
});
