import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { registerSavedSearches } from '../src/saved/routes.js';
import { Ledger } from '../src/inventory/ledger.js';

test('alerts are local, revision guarded, opt-in and reset on filter replacement', async t => {
  const db = new Ledger(':memory:', new Set());
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  registerSavedSearches(app, db.saved, false, undefined, db.alerts);
  const search = {
    name: 'RAM', query: { mode: 'part', q: 'DDR5', includeProviders: ['ebay-us'] },
    intervalMinutes: 15, enabled: false,
  };
  const { id } = db.saved.save(search);
  const url = '/api/saved-searches/' + id + '/alerts';
  const inbox = '/api/saved-searches/inbox';
  const headers = { 'x-pc-scout': 'local' };
  assert.equal((await app.inject({ url })).statusCode, 403);
  assert.equal((await app.inject({ url: inbox, headers, remoteAddress: '203.0.113.1' })).statusCode, 403);
  const first = await app.inject({ url, headers });
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['cache-control'], 'no-store');
  const payload = first.json();
  assert.equal(payload.rule.enabled, false);
  payload.rule.enabled = true;
  payload.rule.target = 185;
  const put = (data: typeof payload) => app.inject({ method: 'PUT', url, headers, payload: data });
  assert.equal((await put({ ...payload, rule: { ...payload.rule, webhook: 'do-not-send' } })).statusCode, 400);
  assert.equal((await put(payload)).statusCode, 200);
  assert.equal((await put(payload)).statusCode, 409);
  assert.equal(db.saved.list().items[0]!.enabled, false);
  assert.deepEqual((await app.inject({ url: inbox, headers })).json(), { items: [], next: null });
  const replay = { method: 'POST' as const, url: inbox + '/replay' };
  assert.equal((await app.inject(replay)).statusCode, 403);
  assert.deepEqual((await app.inject({ ...replay, headers })).json(), {
    delivered: 0, deferred: 0, suppressed: 0, more: false,
  });
  assert.equal((await app.inject({ url: inbox + '?before=bad', headers })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: inbox + '/1/read', headers })).statusCode, 204);
  db.saved.save({ ...search, revision: 1, query: { ...search.query, q: 'DDR4' } }, id);
  assert.equal(db.alerts.settings(id).rule.enabled, false);
  assert.equal((await put(payload)).statusCode, 409);
});
