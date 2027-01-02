import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkedPolicy } from '@pc-scout/providers/wire-budget';
import { attemptGuard, selection } from '../bench/approved-scenarios.mjs';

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
