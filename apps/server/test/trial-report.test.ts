import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewTrial, type Trial } from '../src/host/trial-report.js';
const day = 86400000;
const base: Trial = { kind:'simulation', hostAlias:'trial', startMs:day, channels:['storage'], grants:['storage'],
  maxBytes:1000000, maxRequests:30, restartMs:day*4+1000, days:[] };
test('no automatic scope expansion, unbounded host or missing planned restart', () => {
  reviewTrial(base);
  for (const change of [{ grants:[] }, { channels:['weekly'] }, { channels:['storage','storage'] },
    { maxBytes:0 }, { maxRequests:-1 }, { restartMs:0 }, { hostAlias:'private/secret' }]) {
    assert.throws(() => reviewTrial({ ...base,...change } as Trial));
  }
});

import { reconcileTrial } from '../src/host/trial-report.js';

function exercise(): Trial {
  return { ...base, days: Array.from({length:7}, (_,i) => {
    const startMs=base.startMs+i*day;
    return { startMs, downtimeMs:i===3?60000:0, storageBytes:200+i,
      rebootAt:i===3?base.restartMs:undefined, results:[{
        source:'storage', due:true, status:'checked', requests:2, before:i, reopened:i+1,
        additions:1, removed:0, reportedAdded:1, recoverableGaps:0, lostGaps:0,
        lastAttempt:startMs+2000, lastVerified:startMs+3000,
      }] };
  }) };
}

test('seven UTC days with one restart and exact unique-key additions', () => {
  const report = reconcileTrial(exercise());
  assert.equal(report.requests,14);
  assert.equal(report.downtimeMs,60000);
  assert.equal(report.reports.filter(r=>r.restarted).length,1);
  assert.equal(report.collectionEnabled,false);
  assert.equal(report.reports[6]?.channels[0]?.reopened,7);
  assert.equal(report.kind,'simulation');
  assert.doesNotMatch(JSON.stringify(report), /hostAlias/);
});

test('cached evidence may install real dated keys but cannot renew verification', () => {
  const run=exercise();
  const row=run.days[2]!.results[0]!;
  row.status='cached';
  assert.throws(()=>reconcileTrial(run));
  row.lastVerified=run.days[1]!.results[0]!.lastVerified;
  assert.equal(reconcileTrial(run).reports[2]!.channels[0]!.verified,false);
  row.additions=2;
  assert.throws(()=>reconcileTrial(run));
});

test('refuse missing days, absent restart, changed scopes, unaccounted checks, resource excess and future evidence', () => {
  const edits: ((p:Trial)=>void)[] = [
    p=>{ p.days.pop(); }, p=>{ delete p.days[3]!.rebootAt; }, p=>{ p.days[4]!.startMs++; },
    p=>{ p.maxRequests=13; }, p=>{ p.maxBytes=205; }, p=>{ p.days[5]!.results=[]; },
    p=>{ p.days[3]!.results[0]!.lastAttempt=null; }, p=>{ p.days[4]!.results[0]!.before++; },
    p=>{ p.days[0]!.results[0]!.status='failed'; }, p=>{ p.kind='private'; },
  ];
  for(const edit of edits){ const run=exercise(); edit(run); assert.throws(()=>reconcileTrial(run,day)); }
});
