import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publish, preview } from '../src/components/claims/store.js';
import { header } from '../src/components/claims/stage.js';
import type { Scope } from '../src/components/claims/scope.js';
import { Specifications } from '../src/inventory/specifications.js';
import { candidates } from '../src/inventory/claim-review.js';

function fixture(t: { after: (cb: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(),'spec-review-'));
  const db = new DatabaseSync(':memory:');
  t.after(() => { db.close(); rmSync(dir,{ recursive:true }); });
  db.exec(`CREATE TABLE products(id INTEGER, identity TEXT, created_from INTEGER);
    CREATE TABLE offers(id INTEGER PRIMARY KEY, provider TEXT, external_id TEXT);
    INSERT INTO offers VALUES(1,'example','part');
    CREATE TABLE product_decisions(id INTEGER,product_id INTEGER,active INTEGER,offer_id INTEGER);
    INSERT INTO product_decisions VALUES(1,1,1,1);
    CREATE TABLE product_specifications(id INTEGER PRIMARY KEY, product_id INTEGER,field TEXT,value TEXT,
    source TEXT,license TEXT,verified_ms INTEGER,recorded_ms INTEGER,confidence REAL);`);
  const identity = { manufacturer: 'EXAMPLE', mpn:'KIT-01', revision:'A', kind:'part', variant:{type:'memory'},
    keys:[JSON.stringify(['mpn','EXAMPLE','KIT-01'])] };
  db.prepare('INSERT INTO products VALUES(1,?,1)').run(JSON.stringify(identity));
  const scope: Scope = { maker:'Example', category:'memory', source:'https://maker.example/spec', edition:'1',
    license:'generated', attribution:'Example', approvedMs:1, observedMs:1, expiresMs:200, uses:['compatibility','local-review'],
    fields:['memory.ecc'], parts:['A','B'].map(revision => ({ revision,mpn:'KIT-01',section:'kit' })) };
  const tsv = [header,'KIT-01\tA\tkit\tmemory.ecc\tfalse\t\tP1','KIT-01\tB\tkit\tmemory.ecc\ttrue\t\tP1'].join('\n');
  publish(dir,scope,tsv,5,preview(dir,scope,tsv,5));
  return { db, specs:new Specifications(db), dir };
}
test('PC-84 maps only exact scoped parts, revisions and conditions', t => {
  const {db,specs,dir} = fixture(t);
  assert.deepEqual(candidates(db,specs,dir,1,'P1',10).facts.map(f => f.value), [false]);
  assert.throws(() => candidates(db,specs,dir,1,'P2',10),/no-exact/);
  assert.throws(() => candidates(db,specs,dir,1,'P1',200),/expired/);
  db.exec("UPDATE products SET identity=json_set(identity,'$.revision','C')");
  assert.throws(() => candidates(db,specs,dir,1,'P1',10),/no-exact/);
});

import { review } from '../src/inventory/claim-review.js';
const input = { productId:1, condition:'P1', host:[{ field:'motherboard.ecc',value:false,source:'user',
  license:'user-supplied',verifiedMs:5,confidence:1 }] };
test('PC-84 withdrawal reopens as unknown and prior decisions remain reproducible', t => {
  const { db, specs, dir } = fixture(t);
  const status = (r: ReturnType<typeof review>) => r.report.checks.find(c => c.id === 'ecc')?.status;
  const before = review(db,specs,dir,input,10);
  assert.equal(status(before),'unknown');
  const select = { ...input,change:{ token:before.token,selected:[1] } };
  const first = review(db,specs,dir,select,11);
  assert.equal(status(first),'compatible');
  assert.throws(() => review(db,specs,dir,select,12),/stale/);
  const withdrawn = review(db,specs,dir,{ ...input,change:{token:first.token,selected:[]} },13);
  assert.equal(withdrawn.withdrawn,1);
  assert.equal(status(review(db,new Specifications(db),dir,input,14)),'unknown');
  assert.equal(status(review(db,specs,dir,{...input,asOfDecision:1},15)),'compatible');
  db.exec('UPDATE product_decisions SET id=2');
  assert.throws(() => review(db,specs,dir,{ ...input,change:{token:withdrawn.token,selected:[1]} },16),/stale/);
  assert.ok(review(db,specs,dir,input,17).stale);
});
test('PC-84 conflicting evidence beyond page one vetoes passing selection', t => {
  const { db,specs,dir } = fixture(t);
  for (let i=0;i<101;i++) specs.attest(1,{field:'memory.ecc',value:i===100,source:'https://maker.example/'+i,
    verifiedMs:5,confidence:1,license:'generated'});
  const {token} = review(db,specs,dir,input,10);
  const r = review(db,specs,dir,{ ...input,change:{ token,selected:[1] } },11);
  const check = r.report.checks.find(c => c.id === 'ecc')!;
  assert.equal(check.status,'unknown');
  assert.equal(check.alternatives.length,101);
  assert.equal(r.conflicts,1);
  assert.throws(() => review(db,specs,dir,{...input,host:[{ ...input.host[0],field:'memory.ecc' }]},12),/invalid-host/);
});

test('PC-121 a reviewed profile cannot hide an explicit denial outside the selection', t => {
  const {db,specs,dir}=fixture(t);
  const scope: Scope = { maker:'Example', category:'memory', source:'https://maker.example/spec', edition:'2',
    license:'generated', attribution:'Example', approvedMs:1, observedMs:1, expiresMs:200, uses:['compatibility','local-review'],
    fields:['memory.xmp','memory.profile'],parts:[{mpn:'KIT-01',revision:'A',section:'kit'}] };
  const tsv=[header,'KIT-01\tA\tkit\tmemory.xmp\tfalse\t\tP1','KIT-01\tA\tkit\tmemory.profile\tXMP\t\tP1'].join('\n');
  publish(dir,scope,tsv,5,preview(dir,scope,tsv,5));
  const {token,rows}=review(db,specs,dir,input,10);
  const id=rows.find(r=>r.field==='memory.profile')!.id;
  const out=review(db,specs,dir,{...input,change:{token,selected:[id]}},11);
  assert.ok(out.rows.find(r=>r.selected)!.conflict);
  assert.ok(out.report.checks.filter(c=>c.fields.includes('memory.profile')).every(c=>c.status==='unknown'));
});
