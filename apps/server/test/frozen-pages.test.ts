import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localServer } from '../src/access.js';
import { Ledger } from '../src/inventory/ledger.js';
import { registerSearch } from '../src/search-routes.js';
import { runSearch } from '@pc-scout/engine';
import { ProviderRegistry } from '@pc-scout/providers';
import { run, sources } from './valuation-fixture.js';
import { validatePage } from '../../web/src/lib/frozen-page.js';

test('HTTP frozen results reject cross-owner, changed filters and stale snapshot tokens without a provider retry', async t=>{
  const app=localServer({});
  const ledger=new Ledger(':memory:',sources);
  app.addHook('onClose',async()=>ledger.close());
  t.after(()=>app.close());
  let calls=0;
  const listings=Array.from({length:102},(_,i)=>run('offer'+i).batches.get('shop')![0]!);
  const registry=new ProviderRegistry([{
    definition:{id:'shop',name:'Shop',tier:'T1',cost:'free_open',enabled:true,regions:['US'],kinds:['part'],
      nativeFacets:[],category:'retailer',rateLimit:{rps:1}},
    supports:()=>true, search:async()=>{calls++;return {listings};},
  }]);
  registerSearch(app,ledger,'fixtures',()=>assert.fail(),opts=>runSearch({...opts,registry}));
  const headers={host:'localhost:5173',origin:'http://localhost:5173','sec-fetch-site':'same-origin'};
  const start=await app.inject({method:'POST',url:'/api/search',headers,
    payload:{mode:'part',limit:40,groupDuplicates:false}});
  const id=start.json().searchId;
  const cookie=String(start.headers['set-cookie']).split(';')[0]!;
  const url='/api/search/'+id+'/stream';
  const events=await app.inject({url,headers:{...headers,cookie}});
  const last=JSON.parse(events.body.trim().split('\n\n').at(-1)!.slice(6));
  const pages=last.stats.depth.pages;
  const page=(who=cookie,token=pages.token,extra='')=>app.inject({url:url+'/pages/2'+extra,
    headers:{...headers,cookie:who,'x-scout-snapshot':token}});
  assert.equal((await page('')).statusCode,404);
  assert.equal((await page(cookie,'stale')).statusCode,404);
  assert.equal((await page(cookie,pages.token,'?category=gpu')).statusCode,400);
  const body=(await page()).json();
  assert.equal(validatePage(body,id,2,pages).length,22);
  assert.throws(()=>validatePage(body,'different',2,pages));
  assert.throws(()=>validatePage(body,id,1,pages));
  assert.equal(calls,1);
});
