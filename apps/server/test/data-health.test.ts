import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { normalizeListing, parseFreshnessMinutes } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';

const now = Date.UTC(2027, 0, 1, 4);
const names = new Set(['one', 'two', 'three', 'import-test']);
function run(provider: string, ms: number, id = provider): CollectionRun {
  const row = normalizeListing({
    externalId: 'secret-item', title: 'DDR5 2x16GB UDIMM', category: 'memory', availability: 'active',
    price: 120, identifiers: { upc: '036000291452' }, url: 'https://store.merchant.org/private',
    structured: { brand: 'Kingston', 'memory.ecc': false },
  }, { provider: { id: provider, tier: 'T1', name: provider, region: 'US' }, kind: 'part' })!;
  row.fetchedAt = new Date(ms).toISOString();
  return { id, mode: 'live', kind: 'part', startedMs: ms, finishedMs: ms + 1, outcome: 'completed',
    batches: new Map([[provider, [row]]]), providers: [
      { providerId: provider, name: provider, tier: 'T1', cost: 'free_open', state: 'done',
        pages: 1, fetched: 1, kept: 1, elapsedMs: 1, rawReceived: 1, quality: {
          requests: 1, cacheHits: 0, sourceRows: 1, extractionRejected: 0, duplicates: 0,
          capped: 0, unavailable: 0, layoutErrors: 0, reasons: {},
        } },
    ] };
}

test('health reconciles active links, partial samples, replay, ages and the 14-day UTC window', async t => {
  const db = new Ledger(':memory:', names, parseFreshnessMinutes('US=1'));
  t.after(() => db.close());
  db.record({ ...run('one', now - 300), mode: 'fixtures' });
  const empty = await db.measure(now);
  assert.equal(empty.observations, 0);
  assert.equal(empty.ages.meanMs, null);
  assert.equal(empty.fields.length, 31);
  db.record(run('one', now - 86_400_000, 'yesterday'));
  db.record(run('one', now - 100));
  db.record(run('one', now - 100));
  db.record(run('two', now - 200));
  const good = await db.measure(now);
  assert.equal(good.ages.medianMs, 150);
  assert.equal(good.ages.p95Ms, 200);
  assert.equal(good.competing, 1);
  assert.equal(good.priced, 1);
  const partial = run('three', now - 300);
  partial.providers[0]!.truncated = true;
  db.record(partial);
  const cached = run('one', now - 5, 'cached');
  cached.providers[0]!.quality!.cacheHits = 1;
  db.record(cached);
  const h = await db.measure(now);
  assert.equal(h.linked, 3);
  assert.equal(h.products, 1);
  assert.equal(h.observations, 4);
  assert.equal(h.lifecycle.verified_active, 2);
  assert.equal(h.lifecycle.unknown, 1);
  assert.equal(h.ages.meanMs, 200);
  assert.equal(h.days.at(-2)?.products, 1);
  assert.equal(h.days.at(-1)?.observations, 3);
  assert.equal(h.pastDay, 3);
  assert.equal(h.pastHour, 3);
  assert.equal(h.fields.find(f => f.category === 'memory')!.counts['product.brand'], 3);
  assert.equal(h.fields.find(f => f.category === 'memory')!.listings, 3);
  assert.equal(h.providers.find(p => p.provider === 'three')!.partial, 1);
  assert.equal(h.providers.find(p => p.provider === 'one')!.categories.memory, 1);
  assert.equal(h.providers.find(p => p.provider === 'one')!.repeats, 1);
  assert.deepEqual(h.regions, [['US', 3]]);
  const later = await db.measure(now + 60_000);
  assert.equal(later.lifecycle.stale, 3);
  assert.equal(later.priced, 0);
  assert.equal(later.recent, 0);
});

test('health API reads a reopened WAL database, separates imports and discloses no listing payloads', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'health-'));
  const file = join(dir, 'local.sqlite');
  const db = new Ledger(file, names);
  const input = run('import-test', now - 5, 'import:test');
  input.mode = 'import';
  delete input.providers[0]!.quality;
  db.record(input);
  db.close();
  const reopened = new Ledger(file, names);
  const app = Fastify();
  t.after(async () => { await app.close(); reopened.close(); rmSync(dir, { recursive: true, force: true }); });
  registerInventory(app, reopened, null);
  const read = () => app.inject({ method: 'GET', url: '/api/collection/health' });
  const response = await read();
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.doesNotMatch(response.body, /secret-item|merchant.org|036000291452|local.sqlite/i);
  const h = response.json();
  assert.deepEqual(h.imported, { listings: 1, observations: 1 });
  assert.equal(h.providers[0].attempts, 0);
  assert.equal(h.lifecycle.verified_active, 0);
  assert.ok(h.databaseBytes > 0);
  assert.equal(h.footprint.series.days.length, 365);
  assert.ok(h.footprint.series.days.at(-1) > 0);
  assert.equal(h.footprint.classes.database.state, process.platform === 'win32' ? 'unavailable' : 'measured');
  assert.equal(h.footprint.retention, null);
  assert.ok(!response.body.includes(dir));
  reopened.record(run('two', now - 40));
  assert.equal((await read()).json().listings, 2);
});

test('receipt time survives retries, rollback, erasure and backup without inferring legacy HTTP outcomes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'measure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'live.sqlite');
  const copy = join(dir, 'backup.sqlite');
  const target = join(dir, 'restore.sqlite');
  const { openDatabase } = await import('../src/inventory/database.js');
  const { forgetOffer } = await import('../src/inventory/maintenance.js');
  const { backupInventory, restoreInventory } = await import('../src/inventory/backup.js');
  const db = new Ledger(file, names);
  const clock = t.mock.method(Date, 'now', () => now - 86_400_000);
  db.record(run('one', now - 3 * 86_400_000, 'legacy'));
  clock.mock.mockImplementation(() => now - 1);
  const current = run('two', now - 5000);
  Object.assign(current.providers[0]!.quality!, { requests: 3, successfulRequests: 2 });
  current.providers[0]!.truncated = true;
  db.record(current, () => {});
  assert.equal(db.record(current).status, 'replay');
  const failure = run('three', now - 999);
  failure.providers[0]!.quality!.successfulRequests = 0;
  failure.providers[0]!.state = 'error';
  failure.outcome = 'error';
  failure.batches.clear();
  const invalid = { ...failure, providers: [...failure.providers, ...failure.providers] };
  assert.throws(() => db.record(invalid), /UNIQUE/);
  db.record(failure, () => {});
  const h = await db.measure(now);
  assert.deepEqual([h.savedHour, h.savedDay, h.pastHour, h.storage.length], [1, 1, 1, 2]);
  assert.equal(h.days.at(-2)?.saved, 1);
  assert.deepEqual(h.scheduled, { failed: 1, partial: 1 });
  assert.equal(h.providers.find(p => p.provider === 'one')!.successfulRequests, null);
  assert.deepEqual([h.successfulRequests, h.measuredRequests], [2, 4]);
  assert.equal(h.uniqueSellers, null);
  db.close();
  const edit = openDatabase(file);
  assert.equal(edit.prepare('SELECT count(*) AS n FROM collection_events').get()!.n, 3);
  forgetOffer(edit, 2, 2, () => {});
  edit.close();
  backupInventory(file, copy);
  restoreInventory(copy, target);
  const restored = new Ledger(target, names);
  t.after(() => restored.close());
  const after = await restored.measure(now);
  assert.deepEqual([after.savedHour, after.listings, after.observations], [0, 1, 1]);
  assert.deepEqual(after.storage, h.storage);
  assert.equal(after.successfulRequests, 2);
});

test('impossible HTTP counts fail reconciliation and leave the request rate unknown', async t => {
  const ledger = new Ledger(':memory:', names);
  t.after(() => ledger.close());
  const bad = run('one', now - 100);
  bad.providers[0]!.quality!.successfulRequests = 2;
  ledger.record(bad);
  const h = await ledger.measure(now);
  assert.equal(h.measuredRequests, 0);
  assert.equal(h.successfulRequests, null);
  assert.equal(h.providers[0]!.inconsistent, 1);
  assert.equal(h.lifecycle.verified_active, 0);
});
