import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { defaultRegistry, retailProvider, secondarySources } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { capabilityCounts, providerInfo, registerSources, sourceConfiguration, sourceReport } from '../src/sources.js';

test('source diagnostics never probe, leak credentials or label configured sources as measured', async t => {
  const old = { ...process.env };
  const saved = globalThis.fetch;
  let calls = 0;
  const db = new Ledger(':memory:', new Set(['gsa-auctions']));
  const app = Fastify();
  t.after(async () => {
    globalThis.fetch = saved;
    for (const key of ['PC_SCOUT_GSA_APPROVAL', 'GSA_AUCTIONS_API_KEY', 'EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'PC_SCOUT_EBAY_BROWSE_APPROVAL', 'PC_SCOUT_RETAIL_ROUTES']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
    await app.close();
    db.close();
  });
  globalThis.fetch = async () => { calls++; throw Error('unexpected outbound request'); };
  delete process.env.PC_SCOUT_RETAIL_ROUTES;
  process.env.PC_SCOUT_GSA_APPROVAL = 'free-us-comparison-and-history-through:2099-12-31';
  process.env.GSA_AUCTIONS_API_KEY = 'DEMO_KEY';
  process.env.EBAY_CLIENT_ID = 'never-emit-this';
  process.env.EBAY_CLIENT_SECRET = '  ';
  delete process.env.PC_SCOUT_EBAY_BROWSE_APPROVAL;
  registerSources(app, db, 'fixtures');
  const response = await app.inject('/api/source-status');
  assert.equal(response.statusCode, 200);
  assert.doesNotMatch(response.body, /DEMO_KEY|never-emit-this/);
  const report = response.json<ReturnType<typeof sourceReport>>();
  const row = (id: string) => report.rows.find(r => r.id === id)!;
  assert.equal(report.rows.length, defaultRegistry.count());
  assert.equal(report.mode, 'fixtures');
  assert.equal(report.withMatches, 0);
  assert.equal(report.rows.filter(r => r.state === 'file_only').length, secondarySources.size);
  assert.equal(row('govdeals').state, 'file_only');
  assert.equal(row('newegg').state, 'needs_grant');
  assert.equal(row('facebook-marketplace').state, 'disabled');
  assert.equal(row('bonanza').state, 'fixture_only');
  assert.deepEqual(row('ebay-us').missing, ['EBAY_CLIENT_SECRET', 'PC_SCOUT_EBAY_BROWSE_APPROVAL']);
  assert.equal(row('gsa-auctions').state, 'needs_credentials');
  assert.deepEqual(row('gsa-auctions').missing, []);
  const list = await app.inject('/api/providers');
  assert.equal(list.statusCode, 200);
  assert.doesNotMatch(list.body, /DEMO_KEY|never-emit-this/);
  assert.ok(list.json<ReturnType<typeof providerInfo>[]>().find(p => p.id === 'ebay-us')?.needsCredentials);
  process.env.GSA_AUCTIONS_API_KEY = 'mock-personal-key';
  const ready = sourceConfiguration(defaultRegistry.get('gsa-auctions')!);
  assert.equal(ready.state, 'ready');
  assert.equal(row('gsa-auctions').activity, null);
  assert.equal(calls, 0);
});

test('retail permission, adapter readiness and independent verification remain separate', t => {
  const old = process.env.PC_SCOUT_RETAIL_ROUTES;
  t.after(() => {
    if (old === undefined) delete process.env.PC_SCOUT_RETAIL_ROUTES;
    else process.env.PC_SCOUT_RETAIL_ROUTES = old;
  });
  const scope = (until: string, region = 'US') => JSON.stringify({ newegg: {
    permission: 'collection-comparison-and-history', region, currency: 'USD',
    route: 'merchant', path: '/private-merchant-file.tsv', until,
  } });
  for (const [value, expected] of [
    [scope('2000-01-01T00:00:00Z'), 'expired'], [scope('2099-01-01T00:00:00Z', 'CA'), 'invalid'],
    [scope('2099-01-01T00:00:00Z'), 'approved'],
  ] as const) {
    process.env.PC_SCOUT_RETAIL_ROUTES = value;
    const p = retailProvider('newegg');
    const info = sourceConfiguration(p);
    assert.equal(info.retail?.access, expected);
    assert.equal(info.retail?.verification, 'unverified');
    assert.equal(info.state, expected === 'approved' ? 'ready' : 'needs_grant');
    assert.equal(capabilityCounts([p]).configured, Number(expected === 'approved'));
    assert.doesNotMatch(JSON.stringify(info), /private-merchant-file|collection-comparison-and-history/);
  }
});
