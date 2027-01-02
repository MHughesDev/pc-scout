import { dropTestTrends } from './fixtures/pre-trends.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeListing, type RawListing } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';
import { canonicalGtin } from '../src/inventory/identity.js';

const sources = new Set(['alpha', 'beta']);
const gtin = '036000291452';
const at = Date.UTC(2026, 0, 1);

function run(id: string, source: string, patch: Partial<RawListing> = {}, time = at): CollectionRun {
  const listing = normalizeListing({
    externalId: 'A', url: 'https://store.merchant.org/item/A', title: 'DDR5 2x16GB UDIMM Rev 1.0',
    category: 'memory', price: 125, identifiers: { upc: gtin }, ...patch,
  }, { provider: { id: source, tier: 'T1', name: source, region: 'US' }, kind: 'part' })!;
  listing.fetchedAt = new Date(time).toISOString();
  return {
    id, mode: 'live', kind: 'part', startedMs: time, finishedMs: time + 1, outcome: 'completed',
    providers: [{ providerId: source, name: source, tier: 'T1', cost: 'free_open', state: 'done',
      fetched: 1, kept: 1, elapsedMs: 1, pages: 1 }],
    batches: new Map([[source, [listing]]]),
  };
}

test('GTIN check digits, aliases and independent seller histories', (t) => {
  assert.equal(canonicalGtin(gtin), '00036000291452');
  assert.equal(canonicalGtin('0036000291452'), canonicalGtin(gtin));
  for (const bad of ['036000291453', 'invalid', '00000000', '012345', '12345678901']) {
    assert.equal(canonicalGtin(bad), undefined);
  }
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('a', 'alpha'));
  db.record(run('b', 'beta', { identifiers: { ean: '0036000291452' }, price: 145 }));
  db.record(run('c', 'beta', { price: 140 }, at + 500));
  const [p] = db.catalog.products();
  assert.equal(db.catalog.products().length, 1);
  assert.equal(p!.offers, 2);
  assert.equal(p!.identity.revision, '1.0');
  assert.deepEqual(db.catalog.members(p!.productId).map(x => x.amount), [125, 140]);
  assert.equal(db.history(1).items.length, 1);
  assert.equal(db.history(2).items.length, 2);
  assert.equal(db.catalog.decisions(2).length, 1);
  assert.throws(() => db.catalog.products({ limit: 110 }), RangeError);
});

test('operator change survives reopen, replay and late evidence, and can be reversed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-catalog-'));
  let cleanup: Ledger | undefined;
  t.after(() => { cleanup?.close(); rmSync(dir, { recursive: true, force: true }); });
  const file = join(dir, 'inventory.sqlite');
  const first = new Ledger(file, sources);
  try {
    first.record(run('a', 'alpha'));
    const initial = first.catalog.decisions(1)[0]!;
    assert.equal(first.catalog.correct(1, initial.decisionId, null), 2);
    assert.throws(() => first.catalog.correct(1, initial.decisionId, 1), /Stale/);
    assert.equal(first.catalog.products()[0]?.offers, 0);
  } finally { first.close(); }
  const second = new Ledger(file, sources);
  cleanup = second;
  second.record(run('a', 'alpha'));
  second.record(run('b', 'alpha', { price: 145 }, at + 10));
  second.record(run('older', 'alpha', { title: '4x8GB DDR5 UDIMM' }, at - 10));
  assert.equal(second.catalog.decisions(1).length, 2);
  assert.equal(second.catalog.members(1).length, 0);
  assert.throws(() => second.catalog.correct(1, 2, 999), /Unknown/);
  assert.equal(second.catalog.correct(1, 2, 1), 3);
  assert.equal(second.catalog.members(1)[0]!.amount, 145);
  assert.equal(second.history(1).items.length, 3);
  second.record(run('variant', 'alpha', { title: '4x8GB DDR5 UDIMM' }, at + 20));
  assert.equal(second.catalog.decisions(1).at(-1)?.reason, 'operator_evidence_changed');
});

test('catalog writes roll back atomically with collection', (t) => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const batch = run('x', 'alpha');
  batch.providers.push(batch.providers[0]!);
  assert.throws(() => db.record(batch));
  assert.deepEqual(db.catalog.products(), []);
  assert.deepEqual(db.catalog.decisions(1), []);
  assert.equal(db.record({ ...run('demo', 'alpha'), mode: 'fixtures' }).observed, 0);
  assert.deepEqual(db.catalog.products(), []);
});

test('versioned reference hints are separate from operator-verified claims and preserve disagreements', (t) => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const specs = db.catalog.specs;
  const ref = specs.reference('gpu', 'rtx-5090');
  assert.equal(ref?.model.name, 'RTX 5090');
  assert.equal(ref?.verified, false);
  assert.equal(ref?.license, null);
  assert.equal(specs.reference('cpu', 'i9-14900kf')?.model.name, 'i9-14900KF');
  assert.equal(specs.reference('cpu', 'i9-14900k')?.model.name, 'i9-14900K');
  assert.equal(specs.reference('cpu', 'i9-14900k', 'earlier-version'), null);
  db.record(run('a', 'alpha'));
  assert.deepEqual(specs.fields(1), []);
  const claim = { field: 'memory.speedMTs', value: 4800, verifiedMs: at, confidence: 0.95,
    source: 'https://manufacturer.example/spec/kit', license: 'LicenseRef-TestFixture' };
  assert.equal(specs.attest(1, claim), true);
  assert.equal(specs.attest(1, claim), false);
  assert.equal(specs.fields(1)[0]!.conflict, false);
  assert.equal(specs.attest(1, { ...claim, source: 'https://archive.example/kit', value: 5200 }), true);
  assert.deepEqual(specs.fields(1).map(x => [x.value, x.conflict]), [[4800, true], [5200, true]]);
  assert.equal(specs.fields(1, 0, 1)[0]!.conflict, true);
  assert.throws(() => specs.attest(1, { ...claim, license: '' }), RangeError);
  assert.throws(() => specs.attest(1, { ...claim, source: claim.source + '?apikey=test' }), RangeError);
  assert.throws(() => specs.attest(1, { ...claim, confidence: 2 }), RangeError);
});

test('structured manufacturer plus exact MPN keeps lookalikes separate and rejects storefront identifiers', (t) => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const structured = { brand: 'Acme', model: 'K-series' };
  const kit = { structured, identifiers: { mpn: 'KIT-32A' } };
  db.record(run('a', 'alpha', kit));
  db.record(run('b', 'beta', { ...kit, identifiers: { mpn: 'kit-32a' } }));
  db.record(run('c', 'alpha', { ...kit, externalId: 'B', identifiers: { mpn: 'KIT-32B' } }));
  db.record(run('d', 'alpha', { ...kit, externalId: 'C', structured: { brand: 'Other' } }));
  assert.deepEqual(db.catalog.products().map(p => p.offers), [2, 1, 1]);
  assert.equal(db.catalog.products()[0]?.identity.model, 'K-SERIES');
  db.record(run('e', 'alpha', { externalId: 'D', identifiers: { sku: 'KIT-32A' }, structured }));
  db.record(run('f', 'alpha', { externalId: 'E', identifiers: { mpn: 'KIT-32A' } }));
  db.record(run('g', 'alpha', { externalId: 'F', identifiers: { upc: '036000291453' } }));
  db.record(run('h', 'alpha', { externalId: 'G', identifiers: { upc: gtin, ean: '4006381333931' } }));
  const queue = db.catalog.review();
  assert.deepEqual(queue.map(x => x.reason), [
    'insufficient_evidence', 'insufficient_evidence', 'invalid_gtin', 'conflicting_identifiers',
  ]);
  assert.deepEqual(db.catalog.review({ after: queue[0]!.decisionId, limit: 1 }), [queue[1]]);
  assert.throws(() => db.catalog.review({ after: -1 }), RangeError);
  const item = queue[0]!;
  db.catalog.correct(item.offerId, item.decisionId, null);
  assert.equal(db.catalog.review().length, 3);
  assert.equal(db.catalog.decisions(item.offerId).at(-1)?.reason, 'operator_removed');
});

test('variant mismatches and contradictory aliases remain in review until an explicit decision', (t) => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const structured = { brand: 'Acme' };
  db.record(run('a', 'alpha', { structured, identifiers: { mpn: 'KIT-32A', upc: gtin } }));
  db.record(run('b', 'beta', { structured, identifiers: { mpn: 'KIT-32B', ean: '4006381333931' } }));
  db.record(run('c', 'beta', { externalId: 'B', structured, identifiers: { upc: gtin, mpn: 'KIT-32B' } }));
  db.record(run('d', 'beta', { externalId: 'C', title: 'DDR5 4x8GB UDIMM Rev 1.0' }));
  db.record(run('e', 'beta', { externalId: 'D', title: 'DDR5 2x16GB UDIMM Rev 2.0' }));
  const queue = db.catalog.review();
  assert.deepEqual(queue.map(x => x.reason), ['conflicting_aliases', 'variant_conflict', 'variant_conflict']);
  assert.deepEqual(queue[0]?.evidence.candidates, [1, 2]);
  assert.deepEqual(db.catalog.products().map(p => p.offers), [1, 1]);
  const item = queue[0]!;
  const correction = db.catalog.correct(item.offerId, item.decisionId, 2);
  assert.equal(db.catalog.review().length, 2);
  assert.deepEqual(db.catalog.products().map(p => p.offers), [1, 2]);
  db.catalog.correct(item.offerId, correction, 1);
  assert.deepEqual(db.catalog.products().map(p => p.offers), [2, 1]);
  assert.equal(db.catalog.decisions(item.offerId).length, 3);
});

test('upgrade from inventory v1 preserves histories and supports small replay-safe backfill batches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-upgrade-'));
  try {
    const file = join(dir, 'inventory.sqlite');
    const original = new Ledger(file, sources);
    try {
      original.record(run('a', 'alpha'));
      original.record(run('b', 'beta'));
      original.record(run('c', 'alpha', { price: 129 }, at + 1));
    } finally { original.close(); }
    // Reduce only this temporary fixture to the original inventory schema.
    const fixture = new DatabaseSync(file);
    try {
      fixture.exec(`
        ${dropTestTrends}
      DROP TABLE seller_scopes;
        DROP TABLE http_outcomes;
        DROP TABLE collection_events;
        DROP TABLE daily_storage;
        DROP TRIGGER alert_query_change;
        DROP TRIGGER alert_pause;
        DROP TABLE alert_events;
        DROP TABLE alert_watch;
        DROP TABLE alert_rules;
        DROP TABLE scheduled_cooldowns;
        DROP TABLE scheduled_requests;
        DROP TABLE saved_sources;
        DROP TABLE saved_searches;
        DROP INDEX offers_seen;
        CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC);
        ALTER TABLE offers DROP COLUMN title_lower;
        DROP INDEX offers_latest;
        DROP INDEX history_expiry;
        DROP TABLE deletion_watermarks;
        DROP TABLE provider_quality;
        DROP TABLE product_specifications;
        DROP TABLE hardware_models;
        DROP TABLE hardware_releases;
        DROP TABLE product_decisions;
        DROP TABLE product_keys;
        DROP TABLE products;
        PRAGMA user_version = 1;
      `);
    } finally { fixture.close(); }
    const upgraded = new Ledger(file, sources);
    try {
      assert.equal(upgraded.inventory({ q: 'DDR5' }).items.length, 2);
      assert.deepEqual(upgraded.catalog.products(), []);
      assert.throws(() => upgraded.catalog.backfill(0), RangeError);
      assert.equal(upgraded.catalog.backfill(1), 1);
      assert.equal(upgraded.catalog.products()[0]!.observationId, 3);
      assert.equal(upgraded.catalog.backfill(1), 1);
      assert.equal(upgraded.catalog.backfill(), 0);
      assert.equal(upgraded.catalog.products()[0]!.offers, 2);
      assert.equal(upgraded.history(1).items.length, 2);
    } finally { upgraded.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
