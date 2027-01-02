import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { calendar, classify, type Manifest } from '../src/market/calendar/index.js';

const now=Date.UTC(2027,0,1,23,59);
test('calendar reconciles retained publication populations without scheduling missing item prices or rewriting files',t=>{
  const folder=mkdtempSync(join(tmpdir(),'calendar-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const access=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected request');});
  const report=calendar(folder,now);
  assert.deepEqual(readdirSync(folder),[]);
  assert.equal(report.requests,0);
  assert.deepEqual(report.candidates,[]);
  assert.deepEqual(report.sources.map(s=>s.cells),[68376,209,6483,241,2005]);
  const weekly=report.sources.find(s=>s.source==='weekly')!;
  assert.equal(weekly.editions,12);
  assert.equal(weekly.intervals.reduce((n,i)=>n+(i.cells??0),0),1813);
  assert.equal(weekly.intervals.at(-1)?.kind,'unpublished');
  const models=report.sources.find(s=>s.source==='histories')!;
  assert.equal(models.overlapCandidates,15);
  assert.deepEqual(models.intervals.map(i=>i.from),['2026-12-05','2026-12-07','2026-12-21']);
  assert.ok(models.intervals.every(i=>i.kind==='unknown' && !i.candidate));
  assert.ok(report.sources.every(s=>!s.incomplete)); assert.equal(access.mock.callCount(),0);
  writeFileSync(join(folder,'2026-W51.json'),'invalid');
  const second=calendar(folder,now);
  assert.deepEqual(second.candidates,[]);
  assert.equal(second.sources[0]!.cells,68376);
  assert.ok(second.sources[0]!.notes.some(n=>n.includes('invalid')));
  assert.deepEqual(readdirSync(folder),['2026-W51.json']);
});

test('only complete, recent, indexed internal weeks are eligible for a manifest check',()=>{
  const input:Manifest={source:'weekly',editions:[{date:'2026-12-07',absent:2,status:'revised'},
    {date:'2026-12-21'}],missingWeeks:['2026-W51']};
  const first=classify(input,now);
  assert.deepEqual(first.candidates.map(c=>c.week),['2026-W51']);
  assert.ok(first.intervals.some(i=>i.kind==='revision'));
  assert.equal(classify({...input,withheld:['2026-W51']},now).candidates.length,0);
  assert.equal(classify({...input,incomplete:true},now).candidates.length,0);
  assert.equal(classify({...input,missingWeeks:[]},now).candidates.length,0);
  const deep=classify({...input,editions:[...input.editions.slice(0,1),{date:'2027-07-12'}]},Date.UTC(2027,6,20));
  assert.equal(deep.intervals.find(i=>i.week==='2026-W51')?.kind,'outside_window');
  assert.equal(deep.candidates.length,0);
  const rollover=classify({source:'weekly',editions:[{date:'2026-12-21'},{date:'2027-01-04'}],
    missingWeeks:['2026-W53']},Date.UTC(2027,0,12));
  assert.equal(rollover.candidates[0]?.week,'2026-W53');
});

test('daily overwrites, sealed archives, missing manifests and identifier prerequisites stay separate',()=>{
  const editions=[{date:'2026-12-29'},{date:'2026-12-31'}];
  assert.equal(classify({source:'catalog',editions},now).intervals[0]!.kind,'overwritten');
  assert.equal(classify({source:'storage',editions},now).intervals[0]!.kind,'unknown');
  assert.equal(classify({source:'identifiers',editions},now).candidates.length,0);
  const fed=classify({source:'identifiers',editions,through:'2027-01-01'},now);
  assert.deepEqual(fed.candidates.map(i=>i.from),['2027-01-01']);
  assert.equal(classify({source:'catalog',editions:[],incomplete:true},now).cells,null);
  assert.equal(classify({source:'storage',editions},Date.UTC(2026,11,25)).incomplete,true);
  assert.throws(()=>classify({source:'weekly',editions:[{date:'2026-02-29'}]},now));
});
