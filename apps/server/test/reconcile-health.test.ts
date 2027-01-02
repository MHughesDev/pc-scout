import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { compactHistory, forgetOffer } from '../src/inventory/maintenance.js';
import { audit } from '../bench/reconcile-health.mjs';

const now = Date.UTC(2027,0,1,12), day = 86400000;
test('independent audit checks the empty API and separate loaded publication populations', async () => {
  const result = await audit(undefined,now);
  assert.equal(result.discrepant,0);
  assert.equal(result.rows.find(r=>r.metric==='uniqueSellers').status,'unsupported');
  assert.equal(result.rows.find(r=>r.metric==='observations').actual,0);
  assert.ok(result.rows.find(r=>r.metric==='pricify.days').actual > 68000);
  assert.ok(result.rows.find(r=>r.metric==='techFuel.histories').actual >= 2005);
});

test('snapshot stays unchanged through replay, expiry, late arrivals, compaction, CLI disagreement and repair', async t => {
  const dir = mkdtempSync(join(tmpdir(),'check-health-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const file = join(dir,'private-canary.sqlite');
  const store = new Ledger(file,new Set(['live','import-local']));
  const record = (id:string, when:number, provider = 'live', auction = false) => {
    const item = normalizeListing({
      externalId:auction?'auction':'private-canary',title:'DDR5 2x16 GB memory UDIMM',
      url:'https://store.merchant.org/item', availability:'active', category:'memory', price:90,
      identifiers:{upc:'036000291452'}, listingType:auction?'auction':'fixed',
      ...(auction?{endsAt:new Date(now-1).toISOString()}:{}),
    },{provider:{id:provider,name:provider,region:'US',tier:'T1'},kind:'part'})!;
    item.fetchedAt = new Date(when).toISOString();
    return store.record({id,kind:'part',mode:provider==='live'?'live':'import',startedMs:when,
      finishedMs:when+1,outcome:'completed',batches:new Map([[provider,[item]]]),
      providers:[{providerId:provider,name:provider,tier:'T1',cost:'free_open',state:'done',pages:1,
        fetched:1,kept:1,elapsedMs:1,rawReceived:1,...(provider==='live'?{quality:{
          requests:1,successfulRequests:1,cacheHits:0,sourceRows:1,extractionRejected:0,duplicates:0,
          capped:0,unavailable:0,layoutErrors:0,reasons:{},
        }}:{})}]});
  };
  record('current',now-300);
  assert.equal(record('current',now-300).status,'replay');
  record('late',now-3*day);
  record('dated',now-400,'live',true);
  record('import:old',now-day,'import-local');
  store.close();
  const check = async () => {
    const bytes = readFileSync(file);
    const result = await audit(file,now,new Map(),false);
    assert.deepEqual(readFileSync(file),bytes);
    assert.deepEqual(readdirSync(dir),['private-canary.sqlite']);
    assert.equal(result.discrepant,0,JSON.stringify(result.rows.filter(r=>r.status==='discrepant')));
    return Object.fromEntries(result.rows.map(r=>[r.metric,r.actual]));
  };
  const counts = await check();
  assert.equal(counts.observations,4);
  assert.equal(counts['lifecycle.ended'],1);
  assert.equal(counts['lifecycle.verified_active'],1);
  assert.equal(counts['imported.listings'],1);
  const edit = openDatabase(file);
  edit.exec('UPDATE offers SET latest=2 WHERE id=1');
  edit.close();
  const child = spawnSync(process.execPath,['--import','tsx','bench/reconcile-health.mjs',file,String(now)],
    {encoding:'utf8',cwd:new URL('../',import.meta.url)});
  assert.equal(child.status,1,child.stderr);
  assert.ok(JSON.parse(child.stdout).rows.some(r=>r.metric==='badPointers' && r.status==='discrepant'));
  assert.doesNotMatch(child.stdout+child.stderr,/private-canary/);
  const repair = openDatabase(file);
  repair.exec('UPDATE offers SET latest=1 WHERE id=1');
  assert.equal(compactHistory(repair,1,10,()=>{},now).removed,1);
  repair.close();
  assert.equal((await check()).observations,3);
  const erase = openDatabase(file);
  forgetOffer(erase,1,1,()=>{});
  erase.close();
  assert.equal((await check()).listings,2);
  writeFileSync(file+'-wal','unfinished');
  await assert.rejects(audit(file,now),/Closed snapshot/);
});
