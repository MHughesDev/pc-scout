import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCohort, comparePrice, nativeQuote, normalizeListing, passesQuery, quoteReview, scoreListings, sortListings, specSignature, type RawListing } from '../src/index.js';

const money = (amount:number,currency='USD')=>({amount,currency});
const item = (patch:Partial<RawListing>={})=> normalizeListing({
  externalId:'kit', category:'memory', identifiers:{mpn:'DDR-KIT-462'}, title:'DDR5 2x16 GB UDIMM', url:'https://shop.example/item?variant=2x16',
  price:80.03, shippingCost:4.29, quantity:62, condition:'refurbished', shipsTo:['CA'], buyerPremium:money(3),
  buyerPremiumPercent:5, charges:{destination:'CA',freight:money(2.25),tax:money(5.76),duty:money(0),
    fees:money(0.11),returns:'final'}, ...patch,
},{provider:{id:'shop',name:'Shop',tier:'T1',region:'US'},kind:'part'})!;

test('native components reconcile once across JSON including explicit zero, fee, stock and return policy',()=>{
  const l = item();
  const q = nativeQuote(JSON.parse(JSON.stringify(l)));
  assert.equal(q.totalMinor,8003+429+300+225+576+0+11);
  assert.equal(q.destination,'CA');
  assert.equal(q.returns,'final');
  assert.equal(q.stock,62);
  assert.equal(q.saleUnits,1);
  assert.deepEqual(q.missing,[]);
  assert.equal(nativeQuote(item({localPickupOnly:true})).totalMinor,undefined);
  assert.equal(nativeQuote(item({buyerPremium:undefined})).totalMinor,undefined);
  assert.equal(nativeQuote(item({shipsTo:['US']})).destination,undefined);
  const partial = nativeQuote(item({charges:{destination:'CA',tax:money(0.001),duty:money(8,'EUR')}}));
  assert.deepEqual(partial.missing,['freight','tax','duty','fees']);
  assert.equal(partial.totalMinor,undefined);
});

test('native arithmetic follows currency precision and protects safe integer bounds',()=>{
  for (const [currency,amount,units] of [['JPY',125,125],['KWD',1.123,1123]] as const) {
    const zero = money(0,currency);
    const q = nativeQuote(item({price:money(amount,currency),shippingCost:0,buyerPremium:zero,
      buyerPremiumPercent:0,charges:{destination:'CA',tax:zero,freight:zero,duty:zero,fees:zero}}));
    assert.equal(q.totalMinor,units);
  }
  const unsafe = item();
  unsafe.price = money(Number.MAX_SAFE_INTEGER,'JPY');
  unsafe.shipping.cost = money(1,'JPY');
  unsafe.buyerPremium = money(0,'JPY');
  const zero = money(0,'JPY');
  unsafe.shipping.charges={destination:'CA',tax:zero,freight:zero,duty:zero,fees:zero};
  assert.equal(nativeQuote(unsafe).totalMinor,undefined);
});

test('strict destination limits, price ranking and the final API quote agree for one complete and nine held offers',()=>{
  const query = {mode:'part',sort:'delivered_price_asc',shipsTo:'CA',priceMax:95.44} as const;
  const good = item();
  const invalid = [
    [item({listingType:'auction',auction:{currentBid:1,buyItNow:34}}),'format'],
    [item({price:1,charges:undefined}),'destination'],
    [item({price:1,charges:{destination:'CA',tax:money(2)}}),'incomplete'],
    [item({price:1,shippingCost:undefined}),'shipping'],
    [item({price:1,localPickupOnly:true}),'pickup'],
    [item({price:1,isLot:true,lotSize:4}),'pack'],
    [item({price:1,condition:undefined}),'condition'],
    [item({price:1,buyerPremium:undefined}),'incomplete'],
    [item({price:1,listingType:'best_offer'}),'format'],
  ] as const;
  for (const [l,reason] of invalid) {
    assert.equal(comparePrice(l,'delivered','USD','CA').excluded,reason);
    assert.equal(passesQuery(l,query),false);
  }
  assert.ok(passesQuery(good,query));
  assert.equal(passesQuery(good,{...query,priceMax:95.43}),false);
  assert.equal(passesQuery(good,{...query,shipsTo:'US'}),false);
  const all = [...invalid.map(c=>c[0]),good];
  scoreListings(all,query,buildCohort(all),Date.UTC(2026,1,3));
  const sorted = sortListings(all,query.sort,'USD',query.shipsTo);
  assert.equal(sorted[0],good);
  assert.deepEqual(JSON.parse(JSON.stringify(good)).score.comparison,{basis:'delivered',amount:money(95.44)});
  assert.equal(good.score.fxAsOf,Date.UTC(2026,1,3));
  assert.equal(sorted.filter(l=>l.score.comparison?.excluded).length,9);
});

test('sale terms and misleading hardware labels block comparisons while a low price alone cannot',()=>{
  const ordinary = item({price:0.01,buyerPremium:undefined,buyerPremiumPercent:undefined});
  assert.equal(quoteReview(ordinary),undefined);
  assert.equal(comparePrice(ordinary,'item','USD').amount?.amount,0.01);
  const otherLayout = item({title:'DDR5 4x8 GB UDIMM'});
  assert.notEqual(specSignature(ordinary),specSignature(otherLayout));
  for(const suffix of ['empty box','deposit only','bracket only','only one module']) {
    const l=item({title:'DDR5 2x16GB UDIMM '+suffix});
    assert.equal(comparePrice(l,'item','USD').excluded,'review',suffix);
    assert.equal(passesQuery(l,{mode:'part',priceMax:200}),false);
  }
  assert.equal(comparePrice(item({listingType:'auction',auction:{currentBid:1,buyItNow:34}}),'item','USD').excluded,'format');
  assert.equal(comparePrice(item(),'with_shipping','USD').excluded,'premium');
});
