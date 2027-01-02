import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import { prepare, encode } from '../src/inventory/health-export.js';
import { run,sources } from './valuation-fixture.js';

test('selected matrix and health reconcile to SQL and API, stale revisions fail closed',async t=>{
  const dir=mkdtempSync(tmpdir()+'/export-'),file=dir+'/ledger.db';
  const ledger=new Ledger(file,sources);
  const db=new DatabaseSync(file);
  const app=Fastify();
  registerInventory(app,ledger,null);
  t.after(async()=>{await app.close();db.close();ledger.close();rmSync(dir,{recursive:true});});
  for(let i=0;i<41;i++)ledger.record(run('item'+i,{seller:{name:'Private name',type:'retailer'}}));
  ledger.record(run('update',{externalId:'item0'}));
  const h=(await app.inject('/api/collection/health')).json();
  const get=(format:string, opts={})=>app.inject({method:'POST',url:'/api/collection/health/export',
    payload:{token:h.matrixToken,scope:'summary',format,...opts}});
  const json=await get('json');
  assert.equal(json.statusCode,200,json.body.slice(0,100));
  const {manifest,metrics}=json.json();
  assert.equal(manifest.count,metrics.length);
  assert.equal(manifest.asOfMs,h.asOfMs);
  assert.ok(manifest.storageMs);
  assert.doesNotMatch(json.body,/Private name|item0|matrixToken|https:|externalId/);
  const csv=await get('csv');
  assert.match(csv.headers['cache-control'] as string,/no-store/);
  const lines=csv.body.trimEnd().split('\r\n');
  assert.equal(lines.length,metrics.length+1);
  for(const [i,m] of metrics.entries()){
    assert.deepEqual(lines[i+1]!.split(',').slice(-5),[m.metric,m.dimension,m.key,m.unit,m.value==null?'':String(m.value)]);
  }
  const count=(metric:string)=>metrics.find((m:{metric:string})=>m.metric===metric).value;
  for(const [name,table] of [['products','products'],['listings','offers'],['observations','observations']] as const){
    const sql=db.prepare('SELECT count(*) n FROM '+table).get()!.n;
    assert.equal(count('retained.'+name),sql);
    assert.equal(h[name],sql);
  }
  assert.equal(count("outcomes.available"),h.jobOutcomes?1:0);
  if(h.jobOutcomes) assert.equal(count("outcomes.jobs"),h.jobOutcomes.jobs);
  const matrix=await get('json',{scope:'matrix',provider:'shop',category:'memory'});
  assert.deepEqual(matrix.json().metrics,[{metric:'matrix.listings',dimension:'shop',key:'memory',unit:'listings',value:41}]);
  assert.equal((await get('json',{scope:'matrix',provider:'absent'})).statusCode,400);
  assert.equal((await get('json')).body,json.body);
  ledger.record(run('new'));
  assert.equal((await get('json')).statusCode,409);
  t.diagnostic('Checked '+manifest.count+' metrics, '+json.rawPayload.length+' JSON bytes, '+csv.rawPayload.length+' CSV bytes');
});

test('CSV ignores formulas, long labels, examples and raw IDs. Cancellation stops encoding',async t=>{
  const ledger=new Ledger(':memory:',sources);
  t.after(()=>ledger.close());
  ledger.record(run('one'));
  const h=await ledger.measure();
  h.regions.push(['=SUM(1)',3],['x'.repeat(5000),1],['\t+danger',2],['safe,unsafe',3]);
  h.brands.push(['hidden',4]);
  h.providers[0]!.provider='@unsafe';
  const report=prepare(h,{scope:'summary'});
  assert.ok(report.manifest.omitted>=4);
  const body=[...encode(report,'csv')].join('');
  assert.doesNotMatch(body,/unsafe|SUM|xxxxx|danger|hidden/);
  const controller=new AbortController(), stream=encode(report,'json',controller.signal);
  assert.ok(!stream.next().done);
  controller.abort();
  assert.equal(stream.next().done,true);
  assert.throws(()=>prepare(h,{scope:'matrix',provider:'@unsafe'}));
  assert.throws(()=>prepare(h,{scope:'matrix',category:'bad'}));
  for(const size of [1,100,500]){
    h.providers=Array.from({length:size},(_,i)=>({...h.providers[0]!,provider:'p'+i}));
    const start=performance.now(),rss=process.memoryUsage.rss();
    let bytes=0,peak=rss;
    for(const chunk of encode(prepare(h,{scope:'matrix'}),'json')){
      bytes+=Buffer.byteLength(chunk);peak=Math.max(peak,process.memoryUsage.rss());
    }
    t.diagnostic(JSON.stringify({providers:size,bytes,rssDelta:peak-rss,ms:Math.round(performance.now()-start)}));
  }
});
