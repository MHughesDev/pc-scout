import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import { Ledger } from '../src/inventory/ledger.js';
import { forgetOffer } from '../src/inventory/maintenance.js';
import { registerInventory } from '../src/inventory/routes.js';
import { run, sources, at } from './valuation-fixture.js';

function setup(t: TestContext) {
  const dir = mkdtempSync(tmpdir()+'/trace-'), file = dir+'/ledger.db';
  const ledger = new Ledger(file,sources);
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); ledger.close(); rmSync(dir,{recursive:true}); });
  const trace = (id:number,field='ask') => {
    const result=ledger.trace(1,id,field);
    if ('error' in result) assert.fail(result.error);
    return result;
  };
  return {ledger,db,trace};
}

test('pinned trace has distinct clocks and series, decision links and bounded revisions', t=>{
  const {ledger,trace}=setup(t);
  ledger.record(run('a'));
  ledger.catalog.correct(1,1,null);
  for (let i=2;i<=14;i++) ledger.record(run('r'+i,{externalId:'a',url:'https://shop.merchant.org/item/a',price:i},at+i));
  const report=trace(14);
  assert.equal(report.points.length,12);
  assert.equal(report.boundary,'limit');
  assert.equal(report.points.at(-1)?.id,3);
  assert.equal(report.points[0]?.claim.value,'14 USD');
  assert.equal(report.points[0]?.state,'stale');
  assert.equal(report.points[0]?.observedMs,at+14);
  assert.ok(report.points[0]!.savedMs!>at+14);
  assert.equal(report.decisions[0]?.reason,'operator_removed');
  assert.equal(report.decisions[0]?.observation,1);
  assert.equal(report.decisions[0]?.active,true);
  assert.equal(trace(14,'bid').points[0]?.claim.status,'unknown');
  assert.ok(Buffer.byteLength(JSON.stringify(report))<=16384);
  t.diagnostic(JSON.stringify({bytes:Buffer.byteLength(JSON.stringify(report)),claims:report.options.length,oldest:report.points.at(-1)?.parser}));
  ledger.record(run('replacement',{externalId:'a',url:'https://shop.merchant.org/item/a',identifiers:{upc:'042100005264'}},at+20));
  assert.equal(trace(15).points.length,1);
  assert.equal(trace(15).boundary,'changed_identity_or_terms');
  assert.deepEqual(ledger.trace(1,14,'ask'),{error:'changed'});
});

test('redacts contradictory RAM, untrusted text and URLs and separates expiry from observed stock', t=>{
  const {ledger,trace,db}=setup(t);
  ledger.record(run('a',{endsAt:new Date(at+2000).toISOString()}));
  db.exec(`UPDATE observations SET snapshot=json_set(snapshot,
    '$.specs.attributes."memory.ecc"',1,'$.specs.attributeConflicts',json_array('memory.ecc'),
    '$.specs.attributes."product.model"','https://restricted.example/',
    '$.provenance."memory.ecc"',json_object('source','structured','confidence',0.9,'raw','secret'))`);
  const report=trace(1,'memory.ecc');
  assert.equal(report.points[0]?.claim.status,'conflict');
  assert.equal(report.points[0]?.claim.value,null);
  assert.equal(report.points[0]?.claim.confidence,0.9);
  const model=trace(1,'product.model');
  assert.equal(model.points[0]?.claim.status,'withheld');
  assert.doesNotMatch(JSON.stringify([report,model]),/secret|restricted|https:|merchant/);
  assert.equal(trace(1,'availability').points[0]?.claim.value,'active');
  assert.equal(trace(1,'availability').points[0]?.state,'ended');
});
test('private route rejects unsupported fields and disappears on erasure', async t=>{
  const {ledger,db}=setup(t);
  ledger.record(run('a'));
  const app=Fastify();
  t.after(()=>app.close());
  registerInventory(app,ledger,null);
  const url='/api/inventory/1/trace?observationId=1&field=';
  const response=await app.inject(url+'ask');
  assert.equal(response.headers['cache-control'],'no-store');
  assert.equal(response.statusCode,200);
  for(const field of ['__proto__','constructor','https://example.org/','raw','url','gpu.fans']) {
    assert.equal((await app.inject(url+field)).statusCode,400);
  }
  assert.equal((await app.inject(url.replace('Id=1','Id=2')+'ask')).statusCode,409);
  forgetOffer(db,1,1,()=>{});
  assert.equal((await app.inject(url+'ask')).statusCode,404);
});
