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
    CREATE TABLE product_decisions(id INTEGER,product_id INTEGER,active INTEGER);
    INSERT INTO product_decisions VALUES(1,1,1);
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
