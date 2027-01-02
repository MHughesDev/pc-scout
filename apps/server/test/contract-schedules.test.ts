import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schedules } from '../src/market/contract-schedules/index.mjs';

const example = {code:'SKU', configuration:'base', cents:10000, currency:'USD', basis:'ceiling',
  minimum:1, maximum:9, unit:'each', services:['support']};
const release = { program:'WA-DES', buyer:'WA-usage-agreement', contract:'example', manufacturer:'Example',
  review:'test-only', permission:'free-local-comparison-and-history', rightsThrough:'2027-12-31',
  begins:'2026-01-01', ends:'2026-12-31', published:'2026-01-01', effective:'2026-01-01', amendment:'A',
  complete:true, lines:[example, {...example,minimum:10,maximum:null,cents:9000}] };
const read = (data: unknown[], units = 1, asOf = '2026-08-01', buyer = release.buyer) =>
  schedules(data,{units,asOf,buyer},'2027-01-01');

test('schedules separate eligibility, services, volume breaks, expired and percentage-only prices', () => {
  assert.equal(read([release],9).offers[0].cents,10000);
  assert.equal(read([release],10).offers[0].cents,9000);
  assert.equal(read([release]).offers[0].hardwareOnly,false);
  assert.equal(read([release],1,'2027-01-01').priceable,0);
  assert.equal(read([release],1,'2026-04-01','NY-authorized-user').priceable,0);
  assert.equal(read([{...release,lines:[{discountPercent:30},{...example,currency:'CAD'},null]}]).withheld,3);
  assert.throws(() => read([{...release,rightsThrough:'2026-02-01'}]));
  assert.throws(() => read([{...release,lines:[example,{...example,maximum:50}]}]));
  assert.throws(() => read([{...release,permission:null}]));
});

test('amendment history remains queryable and a withdrawn line cannot return through a replay', () => {
  const next = {...release,amendment:'B',effective:'2026-07-01',published:'2026-07-03',lines:[]};
  const report = read([next,release,release]);
  assert.deepEqual([report.retained,report.replayLines,report.amendments,report.priceable],[2,2,2,0]);
  assert.equal(read([next,release],1,'2026-07-02').priceable,1);
  assert.throws(() => read([release,{...release,lines:[]}]));
  assert.throws(() => read([release,{...release,amendment:'C'}]));
  assert.throws(() => read([{...next,complete:false}]));
});
