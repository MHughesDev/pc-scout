import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import { run, sources } from './valuation-fixture.js';
import { sample } from './benchmark-fixture.js';

test('workload reads are local, bounded and reject malformed denominators', async () => {
  const app = Fastify();
  const book = new Ledger(':memory:', sources);
  try {
    registerInventory(app, book);
    assert.deepEqual((await app.inject('/api/benchmarks')).json(), { workloads: [] });
    book.record(run('a', {}, Date.now() - 5));
    book.benchmarks.record([sample()]);
    const report = '/api/benchmarks/compare?workload=Synthetic%20test&currency=USD&basis=item&destination=US&days=30';
    const response = await app.inject(report);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.json().groups[0].items[0].sample.sampleId, 's1');
    for (const url of [report.replace('USD', 'ZZZ'), report.replace('item', 'bid'), report.replace('30', '3000')]) {
      assert.equal((await app.inject(url)).statusCode, 400);
    }
  } finally { await app.close(); book.close(); }
});
