import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { registerInventory } from '../src/inventory/routes.js';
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
    assert.deepEqual(page.totals,{label:'All',products:1,listings:127,verified:126,observations:128,invalidDates:0,evidence:[]});
    assert.deepEqual(page.unknown,{label:'Unknown',products:0,listings:1,verified:1,observations:1,invalidDates:0,evidence:[]});
    assert.ok(page.groups.length<=20);
    seen.push(...page.groups);
    afterLabel=page.afterLabel ?? '';
  } while(afterLabel);
  assert.deepEqual(seen.map(g=>g.label),Array.from({length:125},(_,i)=>'MARKET '+String(i).padStart(3,'0')));
  assert.deepEqual(seen[0],{label:'MARKET 000',products:0,listings:0,verified:0,observations:1,invalidDates:0,evidence:[]});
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

test('trace dated aliases without maker substitution, keep location, market and actual destinations distinct', t=>{
  const dir = mkdtempSync(join(tmpdir(),'declared-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const file = join(dir,'db.sqlite');
  const ledger = new Ledger(file,sources,policy);
  ledger.record(run('kingston',{structured:{manufacturer:'Factory',brand:'Kingston FURY'},
    location:{country:'CA'},shipsTo:['GB','gb','DE']}));
  ledger.record(run('case',{structured:{Brand:'kingston  fury'},shippingCost:0}));
  ledger.record(run('older',{structured:{brand:'Kingston FURY'},localPickupOnly:true,shipsTo:['US']},Date.UTC(2020,6,2)));
  ledger.record(run('stray',{structured:{manufacturer:'N/A',brand:'Name',BRAND:'conflict'},shipsTo:['US','*']}));
  ledger.record(run('legacy',{structured:{manufacturer:'private@example.org'}}));
  ledger.close();
  const db = openDatabase(file);
  t.after(()=>db.close());
  assert.doesNotMatch(String(db.prepare("SELECT json_extract(snapshot,'$.manufacturer') label FROM observations ORDER BY id DESC LIMIT 1").get()!.label),/@/);
  const read = (dimension: Parameters<typeof scanPopulations>[2]['dimension'])=>scanPopulations(db,policy,{...base,dimension});
  assert.deepEqual(read('market').groups.map(g=>[g.label,g.listings]),[['US',5]]);
  assert.deepEqual(read('origin').groups.map(g=>[g.label,g.listings]),[['CA',1]]);
  assert.deepEqual(read('manufacturer').groups.map(g=>[g.label,g.listings]),[['FACTORY',1]]);
  const labels = read('brand');
  assert.equal(labels.unknown.listings,2);
  assert.deepEqual(labels.groups.map(g=>[g.label,g.listings]),[['KINGSTON FURY',3]]);
  const alias = labels.groups[0]!.evidence[0]!;
  assert.deepEqual([alias.id,alias.version,alias.listings,alias.observations],['kingston-fury',1,2,2]);
  const shipping = read('destination');
  assert.deepEqual(shipping.groups.map(g=>[g.label,g.listings]),[['DE',1],['GB',1]]);
  assert.equal(shipping.unknown.listings,4);
  assert.equal(shipping.totals.listings,5);
});

test('population pages pin category, provider, dimension, revision and lifecycle cutoff', async t=>{
  const ledger = new Ledger(':memory:',sources,policy);
  const app = Fastify();
  registerInventory(app,ledger,null);
  t.after(async()=>{await app.close();ledger.close();});
  for(let i=0;i<25;i++) ledger.record(run('m'+i,{structured:{brand:'Name '+i}}));
  ledger.record(run('unknown'));
  const health = (await app.inject('/api/collection/health')).json();
  const read = (extra={})=>app.inject({method:'GET',url:'/api/collection/populations',
    query:{token:health.matrixToken,category:'memory',provider:'shop',dimension:'brand',...extra}});
  const first = await read(), page = first.json();
  assert.equal(first.statusCode,200);
  assert.equal(page.asOfMs,health.asOfMs);
  assert.equal(page.totals.listings,health.listings);
  assert.equal(page.totals.verified,health.lifecycle.verified_active);
  assert.equal(page.unknown.listings,1);
  assert.equal(page.groups.length,20);
  assert.doesNotMatch(first.body,/merchant.org|externalId|title|identifiers/);
  const cursor = page.next;
  const last = (await read({cursor})).json();
  assert.equal(last.groups.length,5);
  assert.equal(last.next,null);
  assert.deepEqual(last.unknown,page.unknown);
  for (const other of [{category:'pc'},{provider:'none'},{dimension:'market'}]) {
    assert.equal((await read({cursor,...other})).statusCode,409);
  }
  assert.equal((await read({provider:'none'})).json().totals.listings,0);
  assert.equal((await read({category:'storage'})).json().totals.listings,0);
  assert.equal((await read({dimension:'raw'})).statusCode,400);
  ledger.record(run('new'));
  assert.equal((await read({cursor})).statusCode,409);
});
