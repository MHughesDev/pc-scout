import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Fastify from 'fastify';
import { Ledger } from '../src/inventory/ledger.js';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { registerSavedSearches } from '../src/saved/routes.js';

const search = {
  name: 'DDR5 kit', intervalMinutes: 60, enabled: false,
  query: { mode: 'part', category: 'memory', q: 'DDR5', moduleCount: 2, includeProviders: ['ebay-us'] },
};
const url = '/api/saved-searches';
const headers = { 'x-pc-scout': 'local' };

test('local management requires explicit consent, rejects stale edits and never exposes private queries to cross-site requests', async t => {
  const db = new Ledger(':memory:', new Set());
  const app = Fastify();
  const revoked: string[] = [];
  registerSavedSearches(app, db.saved, false, id => revoked.push(id));
  t.after(async () => { await app.close(); db.close(); });
  for (const request of [
    { headers: {} }, { headers, remoteAddress: '203.0.113.1' },
    { headers: { ...headers, origin: 'https://untrusted.example' } },
    { headers: { ...headers, host: 'untrusted.example' } },
  ]) assert.equal((await app.inject({ url, ...request })).statusCode, 403);
  for (const change of [{ owner: 'someone' }, { enabled: 'false' }, { enabled: undefined },
    { intervalMinutes: 14 }, { intervalMinutes: 10081 }, { name: 'token=secret' }]) {
    const response = await app.inject({ method: 'POST', url, headers, payload: { ...search, ...change } });
    assert.equal(response.statusCode, 400);
    assert.doesNotMatch(response.body, /secret|DDR5/);
  }
  const created = await app.inject({ method: 'POST', url, headers, payload: search });
  assert.equal(created.statusCode, 201);
  const saved = created.json();
  assert.equal(saved.nextRunMs, null);
  assert.equal(saved.format, 1);
  const target = url + '/' + saved.id;
  const payload = { ...search, enabled: true, revision: 1 };
  const updated = await app.inject({ method: 'PUT', url: target, payload, headers });
  assert.equal(updated.json().revision, 2);
  assert.ok(updated.json().nextRunMs > 0);
  assert.equal((await app.inject({ method: 'PUT', url: target, payload, headers })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url, headers, payload: { ...search, enabled: true } })).statusCode, 409);
  const list = await app.inject({ url: url + '?limit=1&offset=0', headers: { ...headers, origin: 'http://localhost:5173' } });
  assert.equal(list.headers['cache-control'], 'no-store');
  assert.equal(list.json().workerEnabled, false);
  assert.equal(list.json().schedules.enabled, 1);
  assert.equal(list.json().schedules.delayed, 0);
  assert.equal(list.json().schedules.pageCheckpoints, 0);
  assert.equal(list.json().total, 1);
  assert.deepEqual(list.json().items[0].query, search.query);
  assert.equal((await app.inject({ method: 'DELETE', url: target + '?revision=1', headers })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url: target + '/pause?revision=2', headers })).statusCode, 204);
  assert.equal(db.saved.list().items[0]?.enabled, false);
  assert.equal((await app.inject({ method: 'DELETE', url: target + '?revision=3', headers })).statusCode, 204);
  assert.deepEqual(revoked, [saved.id, saved.id, saved.id]);
  assert.equal(db.saved.list().total, 0);
});

test('saved search revisions, opt-in and filters survive verified backup and restore', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-saved-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = ['live', 'backup', 'restored'].map(n => join(dir, n + '.sqlite'));
  const db = new Ledger(paths[0]!, new Set());
  const row = db.saved.save({ ...search, enabled: true });
  db.close();
  const snapshot = backupInventory(paths[0]!, paths[1]!);
  assert.equal(snapshot.counts.saved_searches, 1);
  assert.deepEqual(restoreInventory(paths[1]!, paths[2]!), snapshot);
  const restored = new Ledger(paths[2]!, new Set());
  try { assert.deepEqual(restored.saved.list().items, [row]); } finally { restored.close(); }
});
