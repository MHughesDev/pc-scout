import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { PART_CATEGORIES, normalizeListing, type PartCategory } from '@pc-scout/core';
import { defaultRegistry } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { registerInventory } from '../src/inventory/routes.js';
import { Matrix, cellSql } from '../src/inventory/matrix.js';
import { dataHealth } from '../src/inventory/data-health.js';

test('every provider and category reconciles after paging, including unclassified and a whole PC', async t => {
  const db = new Ledger(':memory:',new Set(['red','blue']));
  const app = Fastify();
  registerInventory(app,db,null);
  t.after(async()=>{await app.close();db.close();});
  const now = Date.now()-1000;
  let i=0;
  function add(provider:string,category:PartCategory|'pc'|'unknown',size=1) {
    const kind = category==='pc'?'pc':'part';
    const items = Array.from({length:size},(_,k)=>{
      const id = String(++i);
      const item = normalizeListing({externalId:'private-'+id,title:'Hardware '+id,
        url:'https://shop.merchant.org/'+id,price:120,availability:k===0?'unavailable':'active'},
        {provider:{id:provider,tier:'T1',name:provider,region:'US'},kind})!;
      item.category = category==='pc'||category==='unknown'?undefined:category;
      item.fetchedAt = new Date(now).toISOString();
      return item;
    });
    const result = db.record({id:String(i),kind,mode:'live',startedMs:now,finishedMs:now+1,outcome:'completed',
      batches:new Map([[provider,items]]),providers:[{providerId:provider,name:provider,tier:'T1',cost:'free_open',
        state:'done',pages:1,fetched:size,kept:size,elapsedMs:1,rawReceived:size,quality:{requests:1,
          cacheHits:0,sourceRows:size,extractionRejected:0,duplicates:0,capped:0,unavailable:1,layoutErrors:0,reasons:{}}}]});
    assert.equal(result.observed,size);
  }
  for (const p of ['red','blue']) {
    for(const c of PART_CATEGORIES) add(p,c,c==='memory'?56:1);
    add(p,'pc'); add(p,'unknown');
  }
  const h = (await app.inject('/api/collection/health')).json();
  const read = (provider:string,category:string,options={})=>app.inject({method:'GET',url:'/api/collection/matrix',
    query:{provider,category,token:h.matrixToken,...options}});
  const columns = new Map<string,number>();
  const seen = new Set<number>();
  let next='';
  for(const p of h.providers) {
    let sum=0;
    for(const c of [...PART_CATEGORIES,'pc','unknown']) {
      let cursor, count=0;
      do {
        const res = await read(p.provider,c,cursor?{cursor}:{});
        assert.equal(res.statusCode,200);
        assert.doesNotMatch(res.body,/private-/);
        const page=res.json();
        assert.equal(page.asOfMs,h.asOfMs);
        assert.equal(page.total,p.categories[c]);
        assert.equal(Object.values<number>(page.counts).reduce((s,v)=>s+v,0),page.total);
        assert.equal(page.offset,count);
        assert.ok(page.items.length<=25);
        for(const item of page.items) seen.add(item.offerId);
        count+=page.items.length;
        cursor=page.next;
        if(p.provider==='red' && cursor) next=cursor;
      } while(cursor);
      assert.equal(count,p.categories[c]);
      columns.set(c,(columns.get(c)??0)+count);
      sum+=count;
    }
    assert.equal(sum,p.listings);
  }
  assert.equal(columns.size,33);
  assert.equal(columns.get('unknown'),2);
  assert.equal(columns.get('memory'),112);
  assert.equal(seen.size,h.listings);
  assert.equal(seen.size,db.summary().offers);
  assert.equal((await read('red','memory',{state:'unavailable'})).json().selected,1);
  assert.equal((await read('blue','memory',{cursor:next})).statusCode,409);
  assert.equal((await read('red','memory',{state:'unknown',cursor:next})).statusCode,409);
  assert.equal((await read('red','invalid')).statusCode,400);
  const onlyPart=defaultRegistry.all().find(p=>!p.definition.kinds.includes('pc'))!.definition;
  assert.equal((await read(onlyPart.id,'pc')).json().scope,'unsupported');
  assert.equal((await read(onlyPart.id,'unknown')).json().scope,'empty');
  assert.equal((await read('absent','unknown')).json().scope,'unknown');
  add('blue','memory');
  assert.equal((await read('red','memory',{cursor:next})).statusCode,409);
});

test('expired measurement cannot be silently resumed and scan uses provider index', async t=>{
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  let clock=0;
  const matrix=new Matrix(db,':memory:',new Map(),()=>clock);
  const h=await matrix.pin(async()=>dataHealth(db,new Map(),Date.now()));
  const cell={provider:'blue',category:'memory',token:h.matrixToken!};
  assert.equal((await matrix.page(cell))?.total,0);
  clock=300000;
  assert.equal(await matrix.page(cell),undefined);
  const plan=db.prepare('EXPLAIN QUERY PLAN '+cellSql).all('blue','memory').map(r=>r.detail).join(' ');
  assert.match(plan,/SEARCH o USING .*offers_source_seen/);
  assert.doesNotMatch(plan,/TEMP B-TREE/);
  t.diagnostic(plan);
});
