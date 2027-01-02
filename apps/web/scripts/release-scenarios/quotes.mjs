// Offline strict-price journey. A synthetic provider and an in-memory ledger
// exercise the built UI, local search endpoint and actual SSE serialization.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { runSearch } from '../../../../packages/engine/src/orchestrator.ts';
import { ProviderRegistry, defineProvider } from '../../../../packages/providers/src/index.ts';
import { Ledger } from '../../../server/src/inventory/ledger.ts';
import { registerSearch } from '../../../server/src/search-routes.ts';
import { withBrowser } from './browser.mjs';

const money = amount=>({amount,currency:'USD'});
const kit = {
  externalId:'kit',url:'https://192.0.2.1/item?variant=2x16&color=black#sku-42',
  title:'DDR5 2x16GB UDIMM desktop kit',category:'memory',availability:'active',
  condition:'refurbished',price:80.03,shippingCost:4.29,quantity:62,shipsTo:['CA'],buyerPremium:money(3),
  charges:{destination:'CA',freight:money(2.25),tax:money(5.76),duty:money(0),fees:money(0.11),returns:'final'},
};
const provider = defineProvider({
  definition:{id:'synthetic',name:'Synthetic quotes',category:'retailer',cost:'free_open',regions:['US'],
    kinds:['part'],tier:'T1',nativeFacets:[],rateLimit:{rps:100}},
  async fetch() {
    return [
      {...kit,externalId:'partial',price:1,url:'https://192.0.2.1/partial',charges:{destination:'CA'}},
      {...kit,externalId:'box',price:2,url:'https://192.0.2.1/box',title:kit.title+' empty box'},
      kit,
    ];
  },
});
const registry = new ProviderRegistry([provider]);
const app = createRequire(new URL('../../../server/package.json',import.meta.url))('fastify')({forceCloseConnections:true});
const ledger = new Ledger(':memory:',new Set(['synthetic']));
const asOf = Date.now()-1000;
process.env.PC_SCOUT_MODE='live';
app.get('/api/providers',async()=>[provider.definition]);
app.get('/api/health',async()=>({mode:'live'}));
registerSearch(app,ledger,'live',()=>{},options=>runSearch({...options,registry,readFx:()=>({
  asOf,maxAgeMs:3600_000,rates:{USD:1},
})}));

async function exercise() {
  const until = async fn=>{
    const start=performance.now();
    while (!fn()) {
      if (performance.now()-start>20_000) throw Error('Quote rehearsal did not complete. '+document.body.innerText.slice(-450));
      await new Promise(resolve=>setTimeout(resolve,40));
    }
  };
  await until(()=>document.querySelector('.mode-switch'));
  document.querySelectorAll('.mode-switch button')[1].click();
  const sort=document.querySelector('.order-by select');
  sort.value='delivered_price_asc';
  sort.dispatchEvent(new Event('change',{bubbles:true}));
  const country=()=>document.querySelector('input[pattern]');
  await until(country);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(country(),'CA');
  country().dispatchEvent(new Event('input',{bubbles:true}));
  await until(()=>country().value==='CA');
  document.querySelector('.search-submit').click();
  await until(()=>document.querySelector('.listing-card') && document.querySelector('.search-submit:enabled') &&
    !document.querySelector('.result-count').textContent.includes('Preview'));
  const cards=[...document.querySelectorAll('.listing-card')];
  for(const card of cards) card.querySelector('details.other-offers').open=true;
  return {cards:cards.map(c=>({href:c.querySelector('.card-title a')?.href,details:c.innerText})),
    overflow:document.body.scrollWidth>window.innerWidth+1};
}

let web;
try {
  process.env.PC_SCOUT_API = await app.listen({host:'127.0.0.1',port:0});
  web = await preview({root:fileURLToPath(new URL('../../',import.meta.url)),preview:{port:0,host:'127.0.0.1'}});
  await withBrowser(async ({send,evaluate,events})=>{
    for (const width of [1280,390]) {
      events.length=0;
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});
      await send('Page.navigate',{url:'http://127.0.0.1:'+web.httpServer.address().port});
      const {cards,overflow}=await evaluate(exercise);
      assert.equal(overflow,false);
      const rows=events.find(e=>e.type==='results.snapshot')?.rows;
      assert.deepEqual(rows?.map(l=>l.score.comparison.excluded??'included'),['included','review','incomplete']);
      assert.equal(rows[0].score.comparison.amount.amount,95.44);
      assert.equal(cards.length,3);
      assert.equal(cards[0].href,kit.url);
      for(const value of ['Delivered to CA · $95.44','Buyer premium · $3.00','Tax · $5.76','Stock 62',
          'Returns final','FX publication · '+new Date(asOf).toISOString().slice(0,10)]) {
        assert.ok(cards[0].details.includes(value),value+' missing from '+cards[0].details);
      }
      assert.match(cards[2].details,/Unranked · Incomplete charges/);
      assert.match(cards[1].details,/packaging only/);
      console.log(JSON.stringify({width,included:1,incomplete:1,review:1,nativeMinor:9544,variantPreserved:true,overflow}));
    }
  });
} finally {
  web?.httpServer.closeAllConnections();
  web?.httpServer.close();
  await app.close();
  ledger.close();
}
