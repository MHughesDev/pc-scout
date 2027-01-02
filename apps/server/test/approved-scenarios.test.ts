import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkedPolicy } from '@pc-scout/providers/wire-budget';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { run,sources } from './valuation-fixture.js';
import { attemptGuard, selection, facts, reconcile, checkoutRevision } from '../bench/approved-scenarios.mjs';

const revision='a'.repeat(40), now=Date.UTC(2026,1,20);
const policy=checkedPolicy({limits:{global:10,provider:8,host:7,grant:6},
  routes:[{provider:'shop',host:'store.example',grant:'private',channels:['interactive']}]});
function plan() {
  return {revision,version:1,routes:Object.fromEntries(['memory','pc','auction'].map(id=>[id,{
    provider:'shop',grant:'private',reference:'private-document',hosts:['store.example'],region:'US',
    approvedMs:now-10,expiresMs:now+100, maxRequests:2,
    rights:['automated_search','retain_history','private_display','comparison','free_quota',
      id==='auction'?'live_auction':'recurring_fixed'],
  }]))};
}
const source={definition:{id:'shop',regions:['US'],hasLiveFetch:true,enabled:true,cost:'free_open'},
  supports:(q:any)=>q.includeProviders[0]==='shop' && q.regions[0]==='US'};
const registry={get:()=>source};

test('missing authority, credentials or current scoped rights block every attempt and redact grant labels',()=>{
  const empty=selection(null,null,revision);
  assert.equal(empty.accepted,false);
  assert.ok(empty.scenarios.every((s:any)=>s.requests===null && s.acceptedIds===null && s.gaps.includes('no_approved_route')));
  const input=plan(), report=selection(input,policy,revision,now,registry);
  assert.ok(report.scenarios.every((s:any)=>s.gaps.join()==='not_exercised'));
  assert.equal(report.live,false);
  assert.doesNotMatch(JSON.stringify(report),/private|store.example/);
  assert.throws(()=>selection(input,policy,'b'.repeat(40),now,registry));
  assert.throws(()=>selection({...input,apiKey:'private'},policy,revision,now,registry));
  input.routes.memory!.rights.pop();
  input.routes.pc!.expiresMs=now;
  input.routes.auction!.hosts.push('other.example');
  const gaps=selection(input,policy,revision,now,registry).scenarios.map((s:any)=>s.gaps);
  assert.deepEqual(gaps,[['permission_scope'],['permission_scope'],['shared_budget_scope']]);
  for(const patch of [{cost:'paid'},{regions:['GB']},{hasLiveFetch:false},{credentials:{env:['PC_SCOUT_MISSING_KEY']}}]) {
    const unavailable=selection(plan(),policy,revision,now,{get:()=>({...source,definition:{...source.definition,...patch}})});
    assert.ok(unavailable.scenarios.every((s:any)=>s.gaps.includes('adapter_unavailable')));
  }
});

test('attempt ceiling and permission are checked before each dispatch, failures cannot add capacity',()=>{
  const route=plan().routes.memory!;
  let clock=now, ready=false;
  const reserve=attemptGuard(route,()=>clock,()=>ready);
  assert.throws(reserve);
  ready=true;
  reserve();
  clock=route.expiresMs;
  assert.throws(reserve);
  clock=route.approvedMs-1;
  assert.throws(reserve);
  clock=now;
  reserve();
  assert.throws(reserve);
});

test('archived sources do not borrow a parent repository revision or grant',()=>{
  const archived=checkoutRevision(process.cwd()+'/bench');
  assert.equal(archived,null);
  const check=selection(null,null,archived);
  assert.equal(check.revision,null);
  assert.equal(check.accepted,false);
  assert.throws(()=>selection(plan(),policy,archived,now,registry));
});

test('the default CLI holds all claims and refuses a live invocation with no private approval',()=>{
  const cwd=new URL('..',import.meta.url);
  const run=(args:string[])=>spawnSync(process.execPath,['--import','tsx','bench/approved-scenarios.mjs',...args],
    {cwd,encoding:'utf8',env:{...process.env,PC_SCOUT_MODE:'live',PC_SCOUT_BUDGET_DB:'/missing/private'}} );
  const result=run([]);
  assert.equal(result.status,1);
  const body=JSON.parse(result.stdout);
  assert.equal(body.live,false);
  assert.equal(body.accepted,false);
  assert.equal(body.scenarios.length,3);
  const blocked=run(['--run-approved','/missing/PRIVATE_SECRET']);
  assert.equal(blocked.status,2);
  assert.doesNotMatch(blocked.stderr,/PRIVATE_SECRET/);
});

test('offline contract only: scoped IDs, prices, grouping, reopened freshness and actual expiry must all agree',t=>{
  const dir=mkdtempSync(join(tmpdir(),'exercise-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const file=join(dir,'fixture.sqlite');
  const ledger=new Ledger(file,sources);
  const queries=selection(plan(),policy,revision,now,registry).scenarios;
  for (const {id} of queries) {
    const item=run(id,{},now);
    item.providers[0]!.quality!.successfulRequests=1;
    if (id!=='memory') {
      const auction=id==='auction';
      item.kind='pc';
      const listing=normalizeListing({title:auction?'Damaged gaming computer for parts':
        'Gaming PC Ryzen 7 5800X RTX 4070 32GB RAM 1TB NVMe SSD + 2TB HDD',
        externalId:id,url:'https://shop.merchant.org/item/'+id,condition:auction?'for parts':'used',price:120,
        availability:'active',listingType:auction?'auction':'fixed',
        auction:auction?{currentBid:120,endsAt:new Date(now+5000).toISOString()}:undefined,
      },{kind:'pc',provider:{id:'shop',name:'Shop',tier:'T4',region:'US'}})!;
      listing.fetchedAt=new Date(now).toISOString();
      item.batches=new Map([['shop',[listing]]]);
    }
    assert.equal(ledger.record(item).observed,1);
  }
  ledger.close();
  const db=new DatabaseSync(file,{readOnly:true});
  t.after(()=>db.close());
  for(const scenario of queries) {
    const {id}=scenario;
    const row=db.prepare('SELECT snapshot FROM observations WHERE run_id=?').get(id)!;
    const source=facts(JSON.parse(String(row.snapshot)));
    const groups=[[id]];
    const capture={groups,source:'shop',runId:id,pages:1,requests:1,latencyMs:2,gaps:[],completeCosts:[]};
    const claim={externalId:id,source,rendered:structuredClone(source),claimedSale:false,deliveredMinor:null,
      checkedMs:now+1_000_000,expiredDisplay:id==='auction'?'ended':'stale'};
    const check=(patch={},change={},time=now+3)=>reconcile(db,scenario,{...capture,...change},
      {...plan().routes[id],expiresMs:now+2_000_000},time,new Map(),{groups,rows:[{...claim,...patch}]},now+1_100_000);
    const ok=check();
    assert.deepEqual(ok.gaps,[],id);
    assert.equal(ok.incompleteCosts,1);
    assert.equal(ok.verifiedAfterRestart,1);
    assert.equal(ok.expiredChecks,1);
    assert.doesNotMatch(JSON.stringify(ok),/merchant.org/);
    assert.equal(check({rendered:{...source,price:{currency:'USD',amount:1}}}).mismatches,1);
    assert.equal(check({claimedSale:true}).mismatches,1);
    assert.equal(check({deliveredMinor:100}).mismatches,1);
    assert.equal(check({checkedMs:now+100}).expiredChecks,0);
    assert.equal(check({checkedMs:now+1_200_000}).expiredChecks,0);
    assert.equal(check({}, {runId:'other'}).mismatches,1);
    assert.equal(check({}, {requests:100}).mismatches,1);
    assert.ok(check({}, {groups:[]}).gaps.includes('zero_matches'));
    assert.ok(check({}, {},now+1_000_000).gaps.includes('unverified_at_restart'));
    assert.throws(()=>check({}, {gaps:['PRIVATE_SECRET']}));
  }
});
