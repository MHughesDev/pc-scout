import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { header } from '../src/components/claims/stage.js';
import { preview,publish } from '../src/components/claims/store.js';
import type { Scope } from '../src/components/claims/scope.js';
import { kits } from '../src/components/memory/kits.js';

const base = [
  'saleUnit|kit||','modules|2||','moduleGB|16|GB|','totalGB|32|GB|','moduleMpn|DRAM-1||',
  'rank|1R||','registered|false||','ecc|false||','onDieEcc|true||','densityGbit|16|Gbit|',
];
function load(lines:string[]) {
  const dir = mkdtempSync(join(tmpdir(),'profiles-'));
  try {
    const scope: Scope = { source:'https://example.org/kit',maker:'Test',edition:'one',attribution:'Test',
      license:'synthetic',approvedMs:1,observedMs:1,expiresMs:20,category:'memory',uses:['local-review','compatibility'],
      fields:[...new Set(lines.map(l=>'memory.'+l.split('|')[0]))],parts:[{ mpn:'KIT-1',revision:'A',section:'table' }] };
    const tsv = [header,...lines.map(l=>'KIT-1\tA\ttable\tmemory.'+l.replaceAll('|','\t'))].join('\n');
    publish(dir,scope,tsv,5,preview(dir,scope,tsv,5));
    return kits(dir,10)[0]!;
  } finally { rmSync(dir,{recursive:true}); }
}
test('PC-121 kit and module identities, density and ECC scope survive publication', () => {
  const kit = load(base);
  assert.deepEqual(kit.reasons,[]);
  assert.equal(kit.attributes['memory.ecc'],false);
  assert.equal(kit.attributes['memory.onDieEcc'],true);
  assert.equal(kit.attributes['memory.moduleMpn'],'DRAM-1');
  assert.equal(kit.attributes['memory.densityGbit'],16);
  assert.ok(load(base.map(x=>x.replace('32','64'))).reasons.includes('disputed-total'));
  assert.ok(load(base.map(x=>x.replace('kit','module'))).reasons.includes('disputed-module'));
});

import { profiles } from '../src/components/memory/profiles.js';
const xmp = ['profile|XMP||XMP#1','speedMTs|6000|MT/s|XMP#1','voltageV|1.4|V|XMP#1','timings|30-36-36-76||XMP#1'];
const expo = ['profile|EXPO||EXPO#0','speedMTs|5600|MT/s|EXPO#0','voltageV|1.25|V|EXPO#0','timings|40-40-40||EXPO#0'];
test('PC-121 incomplete timings and contradictory CAS cannot borrow from another profile', () => {
  const rows = profiles(load([...base,...xmp,...expo,'profile|JEDEC||JEDEC']));
  assert.deepEqual(rows.filter(r=>!r.issues.length).map(r=>r.qualifier),['XMP#1']);
  assert.ok(rows.find(r=>r.qualifier==='EXPO#0')!.issues.includes('incomplete-primary-timings'));
  assert.ok(profiles(load([...base,...xmp,'cas|32||XMP#1']))[0]!.issues.includes('conflicting-cas'));
  assert.ok(profiles(load([...base,...xmp,'xmp|false||']))[0]!.issues.includes('disputed-support'));
});

import { memoryOffer } from '../src/components/memory/filter.js';
test('PC-121 filters one complete profile and counts sale units independently of stock', () => {
  const kit = load([...base,...xmp,...expo.map(x=>x.replace('40-40-40','40-40-40-90'))]);
  const offer = { maker:'Test',mpn:'KIT-1',revision:'A',unit:'kit' as const,units:1,modulesPerUnit:2,moduleGB:16 };
  const filter = { 'memory.speedMTs':6000,'memory.voltageV':1.4,'memory.saleUnits':1 };
  assert.equal(memoryOffer(kit,offer,filter).matches.length,1);
  assert.equal(memoryOffer(kit,offer,{ ...filter,'memory.voltageV':1.25 }).matches.length,0);
  assert.equal(memoryOffer(kit,offer,{ ...filter,'memory.expo':true }).matches.length,0);
  assert.equal(memoryOffer(kit,{ ...offer,units:2 },filter).matches.length,0);
  assert.equal(memoryOffer(kit,{ ...offer,unit:'module',modulesPerUnit:1 },filter).matches.length,0);
  assert.equal(memoryOffer(kit,{ ...offer,modulesPerUnit:1,moduleGB:32 },filter).matches.length,0);
  assert.equal(memoryOffer(kit,{ ...offer,units:0 },filter).matches.length,0);
});

import { identityOf, conflicts } from '../src/inventory/identity.js';
import { normalizeListing } from '@pc-scout/core';
test('PC-121 explicit denial on the selected profile vetoes a complete tuple', () => {
  assert.ok(profiles(load([...base,...xmp,'xmp|false||XMP#1']))[0]!.issues.includes('disputed-support'));
  assert.deepEqual(profiles(load([...base,...xmp,'xmp|false||XMP#2']))[0]!.issues,[]);
});
test('PC-121 same GTIN cannot bridge contradictory sale units or module construction', () => {
  const identity = (structured:Record<string,string|number>) => identityOf(normalizeListing({
    title:'DDR5 2x16GB UDIMM Rev A',url:'https://example.org/k',externalId:'1',price:100,category:'memory',
    identifiers:{upc:'036000291452'},structured,
  },{provider:{id:'alpha',tier:'T1',name:'alpha',region:'US'},kind:'part'})!);
  for (const [k,x,y] of [['saleUnits',1,2],['saleUnit','kit','module'],['moduleMpn','DRAM-A1','DRAM-B2'],
    ['densityGbit',16,32]] as const) {
    const a=identity({['memory.'+k]:x});
    assert.equal(conflicts(a,a),false);
    assert.equal(conflicts(a,identity({['memory.'+k]:y})),true,k);
    assert.equal(conflicts(a,identity({})),true,k);
  }
});
