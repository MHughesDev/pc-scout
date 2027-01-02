import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeQuote, normalizeListing, type RawListing } from '../src/index.js';

const money = (amount:number,currency='USD')=>({amount,currency});
const item = (patch:Partial<RawListing>={})=> normalizeListing({
  externalId:'kit', title:'DDR5 2x16 GB UDIMM', url:'https://shop.example/item?variant=2x16',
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
