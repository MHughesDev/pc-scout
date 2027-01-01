import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import { at, run, sources } from './valuation-fixture.js';

test('valuation reads are bounded, historical and offline', async t => {
  const db = new Ledger(':memory:', sources);
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  registerInventory(app, db);
  db.record(run('one', { freeShipping: true }));
  const url = '/api/inventory/1/valuation?currency=USD&destination=US&quantity=1&from=0&through=' + (at + 100);
  const result = await app.inject(url);
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(result.json().groups[0].item.median, 12500);
  assert.equal(result.json().points[0].charges.shipping.min, 0);
  assert.equal(result.json().points[0].conversion.status, 'incomplete');
  assert.equal(result.json().cheapest, null);
  assert.equal((await app.inject(url.replace('/1/', '/99/'))).statusCode, 404);
  for (const bad of [url.replace('USD', 'XXX'), url.replace('quantity=1', 'quantity=-1'),
    url.replace('=US&', '=123&'), url.replace('from=0', 'from=' + (at + 200)), url.split('?')[0]!]) {
    assert.equal((await app.inject(bad)).statusCode, 400);
  }
});
