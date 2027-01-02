import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { linkedRows, scanPopulations } from '../src/inventory/populations.js';
import { at, sources, run } from './valuation-fixture.js';

const policy = new Map([['@shop',15]]);
const base = {asOfMs:at+10, afterLabel:'', token:'test', dimension:'market' as const};

test('ordered pages reconcile more than 100 labels including old-only, unlinked and unknown rows', t=>{
  const dir = mkdtempSync(join(tmpdir(),'populations-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const file = join(dir,'db.sqlite');
  const ledger = new Ledger(file,sources,policy);
  for (let i=124;i>=0;i--) ledger.record(run('id'+i,{},at,'Market '+String(i).padStart(3,'0')));
  ledger.record(run('extra',{},at,'Market 030'));
  ledger.record(run('mystery',{identifiers:undefined},at,'UNKNOWN'));
  ledger.record(run('later',{externalId:'id0',availability:'unavailable'},at+3,'Market 120'));
  ledger.close();
  const db = openDatabase(file);
  t.after(()=>db.close());
  const seen = [];
  let afterLabel = '';
  do {
    const page = scanPopulations(db,policy,{...base,afterLabel});
    assert.deepEqual(page.totals,{label:'All',products:1,listings:127,verified:126,observations:128,invalidDates:0});
    assert.deepEqual(page.unknown,{label:'Unknown',products:0,listings:1,verified:1,observations:1,invalidDates:0});
    assert.ok(page.groups.length<=20);
    seen.push(...page.groups);
    afterLabel=page.afterLabel ?? '';
  } while(afterLabel);
  assert.deepEqual(seen.map(g=>g.label),Array.from({length:125},(_,i)=>'MARKET '+String(i).padStart(3,'0')));
  assert.deepEqual(seen[0],{label:'MARKET 000',products:0,listings:0,verified:0,observations:1,invalidDates:0});
  assert.equal(seen[30]?.products,1);
  assert.equal(seen[30]?.listings,2);
  assert.equal(seen[120]?.listings,2);
  assert.equal(seen[120]?.verified,1);
  assert.equal(seen.reduce((total,g)=>total+g.observations,0),127);
  assert.equal(seen.reduce((total,g)=>total+g.listings,0),126);
  const plan = db.prepare('EXPLAIN QUERY PLAN '+linkedRows+' ORDER BY d.product_id').all().map(r=>r.detail).join(' ');
  assert.match(plan,/product_members/);
  assert.doesNotMatch(plan,/TEMP B-TREE/);
});
