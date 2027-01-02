import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { decide, requirements } from '../bench/readiness.mjs';

const day=86_400_000;
const context={revision:'a'.repeat(40),clean:true,now:Date.UTC(2027,0,1)};
const names=['products','listings','observations','matrix','lifecycle.verified_active','badPointers','brokenReferences'];
const audit={matched:names.length,discrepant:0,bundles:true,rows:names.map(metric=>({metric,status:'matched',expected:0,actual:0}))};
function review(key:string,report:Record<string,unknown>,patch={},ctx=context,health=audit) {
  const [task,workstream,purpose]=requirements[key];
  const scope='b'.repeat(64);
  const entry={task,workstream,purpose,scope,revision:context.revision,report,
    digest:createHash('sha256').update(JSON.stringify(report)).digest('hex'),grant:'1'.repeat(64),approved:true,
    producer:'2'.repeat(64),reviewer:'3'.repeat(64),observedMs:context.now-100,expiresMs:context.now+day,...patch};
  const decision=decide({version:'pc-scout.readiness.v1',scope,receipts:{[key]:entry}},ctx,health);
  assert.equal(decision.commercial,'hold');
  assert.equal(decision.deployment,'hold');
  assert.equal(decision.automaticActions,false);
  return decision.gates[key];
}

test('missing, unapproved, expired, altered or self-reviewed evidence cannot clear a capability',()=>{
  const result=decide({},context,audit);
  assert.equal(result.privatePilot,'hold');
  for(const gate of Object.values(result.gates)) assert.equal(gate.status,'hold');
  const report={synthetic:false,independentReceipts:1,confirmed:1,mismatches:0,unreviewedReversals:0,askOnly:0,bidOnly:0};
  assert.equal(review('payments',report).status,'review_only');
  for(const patch of [{approved:false},{reviewer:'2'.repeat(64)},{digest:'f'.repeat(64)},{observedMs:context.now+1},
    {expiresMs:context.now},{observedMs:context.now-31*day},{purpose:'comparison'},{scope:'1'.repeat(64)},
    {revision:'b'.repeat(40)}]) assert.equal(review('payments',report,patch).status,'hold');
  assert.equal(review('payments',report,{}, {...context,clean:false}).reason,'revision');
  assert.equal(review('payments',report,{},context,{...audit,discrepant:1}).reason,'reconciliation_failed');
  assert.equal(review('payments',{...report,synthetic:true}).status,'hold');
  assert.equal(review('payments',{...report,confirmed:2}).status,'hold');
  assert.equal(review('payments',{...report,askOnly:1}).status,'hold');
});

test('a rehearsal, restricted preview or small capacity trial cannot stand in for field evidence',()=>{
  for(const [key,report] of Object.entries({
    privateRehearsal:{ok:true,scope:'install'},privateRecovery:{kind:'simulation',decision:'go-for-review'},
    incidents:{tracking:true,open:0,expectedProviders:0},identityPrecision:{synthetic:true,precision:1},
    redistribution:{distribution:'hold',scope:'private offline preview'},fullBenchmark:{sample:true,complete:true},
    host:{commissioned:true},sustainedVolume:{status:'review',measuredDays:29},
  })) assert.equal(review(key,report).status,'hold');
  const counts={products:1000000,listings:10000000,observations:100000000};
  const report={lastVerified:counts.observations,lastRecovered:counts.observations,
    stages:[{...counts,target:counts.observations,status:'verified',writerRowsPerSecond:400,
    recovery:{integrity:'ok',restoredCounts:{...counts},restoredReplayAdditions:0}}]};
  assert.equal(review('syntheticCapacity',report).status,'review_only');
  report.stages[0]!.recovery.restoredCounts.observations--;
  assert.equal(review('syntheticCapacity',report).status,'hold');
});

test('all three live journeys require source, costs, paired results, expiry and restart checks',()=>{
  const report={revision:context.revision,version:1,live:true,accepted:true,status:'pass',
    scenarios:['pc','auction','memory'].map(id=>({id,source:'example',pages:1,requests:1,latencyMs:1,
      acceptedIds:2,mismatches:0,incompleteCosts:0,expiredChecks:2,verifiedAfterRestart:2,gaps:[]}))};
  assert.equal(review('liveShopping',report).status,'review_only');
  for(const patch of [{expiredChecks:1},{verifiedAfterRestart:1},{acceptedIds:0},{gaps:['permission']},
    {incompleteCosts:1},{id:'auction'},{mismatches:1}]) {
    const changed={...report,scenarios:[{...report.scenarios[0],...patch},...report.scenarios.slice(1)]};
    assert.equal(review('liveShopping',changed).status,'hold');
  }
});

test('growth recomputes every daily boundary and period totals, including losses and budgets',()=>{
  const units=['products','listings','observations','reference_rows','settled_sales'];
  const flows=(n:number)=>Object.fromEntries(units.map(u=>[u,{organic:n,backfill:0,duplicates:0,revisions:0,erasures:0,losses:0,net:n}]));
  const snapshot=(n:number)=>Object.fromEntries(units.map(u=>[u,n]));
  const startMs=context.now-30*day;
  const report={version:'pc-scout.growth.v1',status:'review',collectionEnabled:false,startMs,endMs:context.now,
    measuredDays:30,gapDays:0,daysMeetingTarget:30,target:{unit:'observations',organic:1},
    budget:{knownRequests:30,maxRequests:30,peakBytes:100,maxBytes:101,completeBudget:true},
    diversity:{recurring:{publisher:1,operator:1,provider:1}},totals:flows(30),
    days:Array.from({length:30},(_,i)=>({date:new Date(startMs+i*day).toISOString().slice(0,10),met:true,measured:true,
      before:snapshot(i),after:snapshot(i+1),totals:flows(1),requests:1,peakBytes:100}))};
  assert.equal(review('sustainedVolume',report).status,'review_only');
  for(const mutate of [(r:typeof report)=>r.days[3]!.after.products++,(r:typeof report)=>r.totals.observations.losses++,
    (r:typeof report)=>r.days[1]!.requests++,(r:typeof report)=>r.days[2]!.measured=false]) {
    const changed=structuredClone(report);mutate(changed);
    assert.equal(review('sustainedVolume',changed).status,'hold');
  }
});

test('incident coverage must include every expected source with a current, fully measured window',()=>{
  const p={provider:'example',schedule:'active',measured:3,sampled:3,lastComplete:context.now-100,
    status:'quiet',signals:[],targetMs:1000,expectedMs:2000};
  const report={tracking:true,expectedProviders:1,minimumJobs:3,providers:[p]};
  assert.equal(review('incidents',report).status,'review_only');
  for (const change of [{lastComplete:context.now-2000},{schedule:'paused'},{measured:2},{targetMs:null},
      {signals:[{state:'ongoing'}]}]) {
    assert.equal(review('incidents',{...report,providers:[{...p,...change}]}).status,'hold');
  }
});
