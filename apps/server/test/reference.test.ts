import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { normalizeListing, type PartCategory, type RawListing } from '@pc-scout/core';
import { referenceIndex } from '../src/inventory/reference.js';
import { observation } from '../src/inventory/observation.js';
import { registerInventory } from '../src/inventory/routes.js';
import { Ledger } from '../src/inventory/ledger.js';
import { loadWeeks } from '../src/market/refresh.mjs';

const { weeks } = loadWeeks(null);
const index = referenceIndex(weeks);
const time = Date.UTC(2026, 11, 30);
const title = 'Crucial Pro Overclocking 32GB (2x16GB) DDR5-6000 CL36 White';
const structured = { brand: 'Crucial' };
const identifiers = { upc: '649528943019', mpn: 'CP2K16G60C36U5W' };
function listing(patch: Partial<RawListing> = {}) {
  const item = normalizeListing({
    externalId: 'kit', url: 'https://shop.merchant.org/kit', title,
    category: 'memory', condition: 'new', price: 300, identifiers, structured, ...patch,
  }, { provider: { id: 'local', tier: 'T1', name: 'Test', region: 'US' }, kind: 'part' })!;
  item.fetchedAt = new Date(time).toISOString();
  return item;
}
const snapshot = (patch?: Partial<RawListing>) => observation(listing(patch))!.snapshot;

test('measured archive identity coverage and traceable evidence for a structured memory kit', () => {
  assert.deepEqual(index.coverage, {
    products: 2278, withGtin: 2129, withMpn: 2263, invalidGtin: 0, sharedGtins: 5, sharedMpns: 4,
    ambiguousProducts: 18, revisedProducts: 56,
  });
  const kit = index.match(snapshot({ quantity: 20 }), time);
  assert.equal(kit.status, 'matched');
  if (kit.status !== 'matched') return;
  assert.deepEqual(kit.matchedBy, ['GTIN', 'maker and MPN']);
  assert.equal(kit.id, 2721);
  assert.equal(kit.date, '2026-12-27');
  assert.equal(kit.cents, 43999);
  assert.equal(kit.store, 'Micro Center (in store)');
  assert.match(kit.source, /blob\/[a-f0-9]{40}\/data\/2026\/W52\/json\/rams\.live\.json$/);
  assert.equal(index.match(snapshot({ identifiers: { mpn: identifiers.mpn } }), time).status, 'matched');
  assert.equal(index.match(snapshot({ identifiers: { ean: '0' + identifiers.upc } }), time).status, 'matched');
  assert.deepEqual(index.match(snapshot(), Date.UTC(2026, 8, 30)), { status: 'excluded', reason: 'no_prior_release' });
  const past = index.match(snapshot(), Date.UTC(2026, 11, 27));
  if (past.status === 'matched') assert.ok(Date.parse(past.generated) <= Date.UTC(2026, 11, 27));
});

test('synthetic round-trip of every latest archived ID never substitutes a different part', () => {
  const categories: Record<string, PartCategory> = {
    ram: 'memory', mobo: 'motherboard', hdd: 'storage', ssd: 'storage',
    gpu: 'gpu', cpu: 'cpu', case: 'case', psu: 'psu',
  };
  const latest = new Map(weeks.flatMap(w => w.rows.map(r => [r[0], r] as const)));
  const outcomes: Record<string, number> = {};
  for (const [id, row] of latest) {
    const result = index.match(snapshot({
      category: categories[row[1]], title: row[2], structured: { brand: row[3] },
      identifiers: { mpn: row[4] ?? undefined, upc: row[5] ?? undefined },
    }), time);
    if (result.status === 'matched') assert.equal(result.id, id);
    if (id === 30021) {
      assert.match(row[2], /rev\.1\.x/i);
      assert.deepEqual(result, { status: 'review', reason: 'identity_evidence' });
    }
    const reason = result.status === 'matched' ? (result.cents === null ? 'unknown_close' : 'priced') : result.reason;
    outcomes[reason] = (outcomes[reason] ?? 0) + 1;
  }
  assert.deepEqual(outcomes, {
    priced: 1813, identity_evidence: 1, unknown_close: 113, missing_kit_layout: 281,
    ambiguous_identifiers: 18, revised_identifiers: 52,
  });
});

test('title resemblance, conflicting IDs, revisions, kit composition and incomparable asks reveal no price', () => {
  const cases: Partial<RawListing>[] = [
    { identifiers: undefined }, { identifiers: { sku: identifiers.mpn } },
    { identifiers: { mpn: identifiers.mpn }, structured: undefined },
    { identifiers: { mpn: identifiers.mpn, gtin: '036000291452' } },
    { identifiers: { ...identifiers, upc: '649528943018' } },
    { identifiers: { ...identifiers, mpn: 'CP2K16G60C36U5B' } },
    { structured: { brand: 'Kingston' } },
    { title: title.replace('2x16GB', '4x8GB') }, { title: title.replace('2x16GB', '32GB') },
    { title: title + ' Rev 2.0' }, { title: 'Pack of 2 ' + title }, { title: 'Bundle ' + title },
    { title: title.replace('DDR5-6000', 'DDR5-5600') }, { title: title.replace('CL36', 'CL32') },
    { title: title.replace('White', 'Black') },
    { condition: 'used' }, { currency: 'CAD' }, { listingType: 'auction' }, { isLot: true }, { quantity: 0 },
  ];
  for (const patch of cases) {
    const match = index.match(snapshot(patch), time);
    assert.ok(match.status !== 'matched' && !('cents' in match) && !('url' in match), JSON.stringify(patch));
  }
  assert.equal(index.match({ ...snapshot(), region: 'GB' }, time).status, 'excluded');
});

test('collisions, publisher revisions and missing Sunday prices cannot inherit another price', () => {
  const release = structuredClone(weeks.at(-1)!);
  const row = release.rows.find(r => r[0] === 2721)!;
  release.rows = [row];
  const another = structuredClone(row);
  another[0] = 999999;
  const collision = referenceIndex([{ ...release, rows: [row, another] }]);
  assert.deepEqual(collision.match(snapshot(), time), { status: 'review', reason: 'ambiguous_identifiers' });
  const corrected = structuredClone(weeks.at(-2)!);
  const prior = structuredClone(row);
  prior[4] = 'CP2K16G60C36U5B';
  corrected.rows = [prior];
  assert.deepEqual(referenceIndex([corrected, release]).match(snapshot(), time),
    { status: 'review', reason: 'revised_identifiers' });
  prior[4] = row[4];
  row[9][6] = [null, null, 1];
  const missing = referenceIndex([release, corrected]).match(snapshot(), time);
  assert.equal(missing.status, 'matched');
  if (missing.status === 'matched') assert.deepEqual([missing.cents, missing.store], [null, null]);
});

test('inventory references bind to the requested observation and respect catalog corrections without ledger writes', async t => {
  const app = Fastify();
  const ledger = new Ledger(':memory:', new Set(['local']));
  t.after(async () => { await app.close(); ledger.close(); });
  registerInventory(app, ledger, null);
  const record = (id: string) => ledger.record({
    id, mode: 'live', kind: 'part', startedMs: time, finishedMs: time + 1, outcome: 'completed',
    providers: [{ providerId: 'local', name: 'Test', tier: 'T1', cost: 'free_open', state: 'done',
      fetched: 1, kept: 1, elapsedMs: 1, pages: 1 }],
    batches: new Map([['local', [listing()]]]),
  });
  const url = '/api/inventory/1/reference?observationId=';
  assert.equal((await app.inject(url + '1')).statusCode, 404);
  record('first');
  const before = ledger.summary();
  assert.equal((await app.inject('/api/inventory/1/reference')).statusCode, 400);
  assert.equal((await app.inject(url + '0')).statusCode, 400);
  const one = await app.inject(url + '1');
  assert.equal(one.statusCode, 200);
  assert.equal(one.headers['cache-control'], 'no-store');
  assert.equal(one.json().cents, 43999);
  assert.deepEqual((await app.inject('/api/collection/reference-coverage')).json(), index.coverage);
  assert.deepEqual(ledger.summary(), before);
  record('second');
  assert.equal((await app.inject(url + '1')).statusCode, 409);
  assert.equal((await app.inject(url + '2')).json().status, 'matched');
  ledger.catalog.correct(1, ledger.catalog.decisions(1)[0]!.decisionId, null);
  const blocked = (await app.inject(url + '2')).json();
  assert.equal(blocked.reason, 'catalog_review');
  assert.ok(!('cents' in blocked));
});
