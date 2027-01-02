import test from 'node:test';
import assert from 'node:assert/strict';
import { busKey, gtinKey, index, weekly, type Candidate } from '../src/components/crosswalk/index.js';
import type { Week } from '../src/market/refresh.mjs';

const entries: Candidate[] = ['usb','pci'].map(bus => ({ source:bus,release:'1',id:'0001:0002',
  keys:[busKey(bus as 'usb'|'pci','0001:0002')],level:'controller',rejected:[] }));
test('PC-120 never shares numeric bus identifiers or falls back from a missing subsystem', () => {
  const ix = index(entries);
  assert.equal(ix.get('usb:0001:0002')!.size,1);
  assert.equal(ix.get('pci:0001:0002:0003:0004'),undefined);
  assert.throws(() => index([...entries,entries[0]!]),/duplicate/);
});
test('PC-120 retains collision history across revised model keys', () => {
  const w = (week:string,mpn:string) => ({ week,revision:'1',rows:[
    [1,'gpu','Same title','Example',mpn,'036000291452'],[2,'gpu','Same title','Example','M2','036000291452'],
  ] }) as unknown as Week;
  const rows = weekly([w('02','M-2'),w('01','M-1')]);
  assert.ok(rows[0]!.rejected.includes('revised-identifiers'));
  assert.equal(index(rows).get(gtinKey('00036000291452'))!.size,2);
});
