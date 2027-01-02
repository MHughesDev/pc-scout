import test from 'node:test';
import assert from 'node:assert/strict';
import { assertScope, type Scope } from '../src/components/claims/scope.js';

const scope: Scope = {
  maker: 'Example', category: 'memory', source: 'https://maker.example/sheet',
  edition: '2026-Q4', attribution: 'Generated sample', license: 'synthetic-local',
  approvedMs: 10, observedMs: 5, expiresMs: 100, uses: ['local-review'],
  fields: ['memory.totalGB','memory.voltageV','memory.ecc'],
  parts: ['A','B'].map(revision => ({ mpn: 'KIT-001', revision, section: 'Table 1' })),
};
test('PC-83 binds approved uses and sheet to explicit revision keys', () => {
  assertScope(scope, 50);
  for (const change of [{ expiresMs: 50 }, { uses: ['compatibility'] }, { fields: ['product.mpn'] },
    { fields: ['gpu.lengthMm'] }, { parts: [] }, { source: 'https://example.org/?secret' },
    { verifiedMs: 51 }, { parts: [{ ...scope.parts[0], mpn: 'KIT-0*' }] },
    { parts: [{ ...scope.parts[0], revision: '1.x' }] }]) {
    assert.throws(() => assertScope({ ...scope,...change } as Scope, 50));
  }
});

import { header, stage } from '../src/components/claims/stage.js';
const table = (...rows: string[]) => [header,...rows.map(r => r.replaceAll('|','\t'))].join('\r\n');
const voltage = 'KIT-001|A|Table 1|memory.voltageV|1350|mV|EXPO';
const ecc = 'KIT-001|B|Table 1|memory.ecc|false||';
test('PC-83 reconciles every field, keeping revision, units and conditional profile', () => {
  const result = stage(scope, table(voltage,ecc,ecc,voltage.replace('mV','MHz'),
    ecc.replace('|B|','|C|'), voltage.replace('1350','1,35'), ecc.replace('memory.ecc','memory.type')), 50);
  assert.deepEqual(result.totals, { input: 7, accepted: 2, duplicate: 1, rejected: 4, deferred: 0,
    new: 2, changed: 0, unchanged: 0 });
  assert.deepEqual(result.edition.claims.map(c => [c.raw,c.value,c.normalizedUnit,c.qualifier]),
    [['1350',1.35,'V','EXPO'],['false',false,'','']]);
  assert.deepEqual(result.issues.map(i => i.reason), ['duplicate','unit-mismatch','wrong-part-or-section',
    'invalid-number','unapproved-field']);
  const again = stage(scope, table(ecc,voltage.replace('1350','1250')), 50, result.edition);
  assert.equal(again.totals.changed,1);
  assert.equal(again.totals.unchanged,1);
  assert.equal(stage(scope, table(ecc,ecc.replace('false','true')),50).totals.deferred,2);
  assert.throws(() => stage(scope, table(...Array(10001).fill(ecc)), 50));
});

import { current, preview, publish, rollback } from '../src/components/claims/store.js';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('PC-83 preview, replay, stale writers, interruption, rollback, damaged edition and expiry', t => {
  const dir = mkdtempSync(join(tmpdir(), 'claims-'));
  t.after(() => rmSync(dir,{ recursive:true }));
  const one = table(ecc), two = table(ecc,voltage);
  const a = preview(dir,scope,one,50);
  assert.equal(current(dir,50),null);
  assert.throws(() => publish(dir,scope,two,50,a),/stale/);
  const first = publish(dir,scope,one,50,a);
  assert.equal(preview(dir,scope,one,50).totals.unchanged,1);
  assert.deepEqual(publish(dir,scope,one,50,preview(dir,scope,one,50)),first);
  const b = preview(dir,scope,two,50);
  mkdirSync(join(dir,'.publish-lock'));
  assert.throws(() => publish(dir,scope,two,50,b));
  rmSync(join(dir,'.publish-lock'),{ recursive:true });
  writeFileSync(join(dir,'current.json.interrupted.tmp'),'{');
  assert.equal(current(dir,50)!.active,a.candidate);
  const bad = table(ecc,'family-only');
  assert.throws(() => publish(dir,scope,bad,50,preview(dir,scope,bad,50)),/incomplete/);
  assert.equal(publish(dir,scope,two,50,b).previous,a.candidate);
  assert.throws(() => publish(dir,scope,two,50,b),/stale/);
  assert.equal(rollback(dir,b.candidate,50).active,a.candidate);
  assert.throws(() => current(dir,100),/expired/);
  writeFileSync(join(dir,a.candidate+'.json'),'{}');
  assert.throws(() => current(dir,50),/damaged/);
});

test('PC-83 cannot displace a different publication or persist undeclared scope metadata', t => {
  const dir = mkdtempSync(join(tmpdir(),'bound-scope-'));
  t.after(()=>rmSync(dir,{recursive:true}));
  const input = table(ecc,voltage);
  const first = preview(dir,scope,input,50);
  publish(dir,scope,input,50,first);
  for (const other of [{...scope,maker:'Different'},{...scope,source:'https://other.example/sheet'}]) {
    assert.throws(()=>preview(dir,other,input,51),/wrong-publication/);
    assert.throws(()=>publish(dir,other,input,51,{active:first.candidate,candidate:first.candidate}),/wrong-publication/);
  }
  assert.throws(()=>preview(dir,{...scope,extra:'unapproved'} as Scope,input,51),/unexpected-scope/);
  assert.throws(()=>preview(dir,{...scope,parts:scope.parts.map(p=>({...p,extra:true}))},input,51),/unexpected-scope/);
  const next = preview(dir,{...scope,edition:'next'},table(ecc),51);
  assert.equal(next.removed,1);
  assert.equal(next.totals.unchanged,1);
  assert.equal(current(dir,51)!.active,first.candidate);
});
