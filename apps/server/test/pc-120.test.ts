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

import { evaluate } from '../src/components/crosswalk/evaluate.js';
import { manufacturerKey } from '../src/inventory/identity.js';
const key = manufacturerKey('Example','GPU-01')!;
const a: Candidate = { source:'maker',release:'r1',id:'1',category:'gpu',level:'exact',
  keys:[key],revision:'A',rejected:[] };
const b = { ...a, id:'2', revision:'B' };
const q = { maker:'Example',mpn:'GPU-01',category:'gpu',revision:'A' };
test('PC-120 holds ambiguous variants, shared GTINs and certification families', () => {
  assert.ok(evaluate([a,b]).items.every(i => !i.eligible));
  assert.deepEqual(evaluate([a,b],q).items.map(i => i.eligible),[true,false]);
  const gtin = gtinKey('00036000291452');
  const collision = [a,b].map(r => ({ ...r,keys:[key,gtin] }));
  assert.ok(evaluate(collision,q).items.every(i => i.reasons.includes('shared-gtin')));
  assert.equal(evaluate([{...a,level:'family'}],q).items[0]!.eligible,false);
  assert.equal(evaluate([{...a,level:'board'}],q).items[0]!.eligible,false);
  assert.equal(evaluate([a],{...q,gtin:'036000291452'}).items[0]!.eligible,false);
  assert.throws(() => evaluate([a],{gtin:'123'}));
  assert.equal(evaluate(entries,{key:'pci:0001:0002:abcd:aaaa'}).total,0);
});

import { localCandidates } from '../src/components/crosswalk/local.js';
test('PC-120 deterministic candidate pages never promote a public reference to exact', () => {
  const search = localCandidates();
  const first = search({ source:'techfuel' });
  assert.equal(first.total,126);
  assert.equal(first.items.length,25);
  assert.equal(first.releases[0]!.eligible,0);
  assert.equal(first.unmapped.reduce((n,x) => n+x.fields.length,0),97);
  const second = search({ source:'techfuel', offset:first.nextOffset! });
  assert.equal(new Set([...first.items,...second.items].map(x => x.id)).size,50);
  assert.deepEqual(first,search({ source:'techfuel' }));
  assert.throws(() => search({ offset:-1 }));
});
