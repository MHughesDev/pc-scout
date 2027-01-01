import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passesQuery, type RawListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { at, run } from './valuation-fixture.js';

type Patch = Partial<RawListing>;
const identifiers = { upc: '036000291452', mpn: 'KIT-32A' };
const base = { title: 'DDR5 2x16GB UDIMM', identifiers, structured: { brand: 'Maker' } };
const attributes = (fields: Record<string, string | number | boolean>): Patch =>
  ({ structured: { brand: 'Maker', ...fields } });
const revision = (rev: string) => attributes({ revision: rev });
const positives: [string, Patch, Patch][] = [
  ['EAN and UPC aliases', {}, { identifiers: { ean: '0036000291452', mpn: 'KIT-32A' } }],
  ['punctuation preserved across case', {}, { identifiers: { ...identifiers, mpn: 'kit-32a' } }],
  ['stock differs', { quantity: 2 }, { quantity: 47 }],
  ['single-letter revision', revision('a'), revision('A')],
  ['identical kit', {}, { title: 'DDR5 32GB (2 × 16GB) UDIMM' }],
  ['same refurbished model', {}, { condition: 'seller refurbished' }],
];
const negatives: [string, Patch, Patch][] = [
  ['single-letter revision changed', revision('a'), revision('B')],
  ['single-digit revision omitted', revision('1'), {}],
  ['structured vs title revision', { title: base.title + ' Rev A' }, { title: base.title + ' Rev A', ...revision('B') }],
  ['conflicting structured revision aliases', {}, attributes({ revision: 'A', rev: 'B' })],
  ['conflicting MPN aliases', {}, attributes({ 'manufacturer part number': 'KIT-32B' })],
  ['conflicting manufacturer aliases', {}, attributes({ manufacturer: 'Other' })],
  ['conflicting GTINs', {}, { identifiers: { ...identifiers, ean: '4006381333931' } }],
  ['misleading title MPN', {}, { title: base.title + ' MPN: KIT-32B' }],
  ['refurb alternate part', {}, { condition: 'refurbished', identifiers: { ...identifiers, mpn: 'KIT-32A-R' } }],
  ['declared pack vs no pack', {}, attributes({ 'pack size': 2 })],
  ['different structured pack sizes', attributes({ 'items per pack': 2 }), attributes({ 'items per pack': 3 })],
  ['title packages', {}, { title: base.title + ' 2 pieces' }],
  ['declared lot', {}, { isLot: true, lotSize: 4 }],
  ['bundle', {}, { title: 'Bundle ' + base.title }],
  ['individual stick', {}, { title: 'DDR5 1x32GB UDIMM' }],
  ['same total, different kit', {}, { title: 'DDR5 4x8GB UDIMM' }],
  ['contradictory structured capacities', {}, attributes({ 'memory.totalGB': 32, 'memory.moduleGB': 16, 'memory.modules': 3 })],
  ['incompatible profile capabilities', attributes({ 'memory.xmp': false }), attributes({ 'memory.xmp': true })],
  ['disputed ECC claim', {}, attributes({ 'memory.ecc': true, ECC: false })],
];

function entry(id: string, patch: Patch, time = at) {
  const data = run(id, { ...base, ...patch }, time);
  const source = id.startsWith('b') ? 'second' : 'shop';
  const listings = data.batches.get('shop')!;
  listings[0]!.provider.id = source;
  data.providers[0]!.providerId = source;
  data.batches = new Map([[source, listings]]);
  return data;
}

const sources = new Set(['shop', 'second']);
test('labeled cross-provider positives link separately priced offers and vetoes always stay out of the group', () => {
  const failures = [];
  for (const [name, first, second] of [...positives, ...negatives]) {
    const db = new Ledger(':memory:', sources);
    try {
      db.record(entry('a', first));
      db.record(entry('b', { ...second, price: 99 }));
      const shouldMatch = positives.some(([label]) => label === name);
      const linked = db.catalog.members(1).length === 2;
      if (linked !== shouldMatch) failures.push(name);
      assert.equal(db.inventory().items.length, 2);
      if (linked && name === 'same refurbished model') {
        const comparison = db.compare(1, { destination: 'US', currency: 'USD', quantity: 1, from: at - 1, through: at + 20 });
        assert.equal(comparison?.excluded['different condition'], 1);
      }
    } finally { db.close(); }
  }
  assert.deepEqual(failures, []);
});

test('structured pack size and conflicting package evidence survive normalization, filtering and persistence', () => {
  const db = new Ledger(':memory:', sources);
  try {
    const pack = entry('a', { ...attributes({ 'package quantity': 2 }), quantity: 18 });
    const listing = pack.batches.get('shop')![0]!;
    assert.equal(listing.provenance?.['product.packSize']?.source, 'structured');
    assert.equal(listing.specs.kind === 'part' && listing.specs.attributes?.['product.packSize'], 2);
    assert.equal(listing.specs.memory?.modules, 2);
    assert.ok(passesQuery(listing, { mode: 'part', category: 'memory', attributeFilters: { 'product.packSize': 2 } }));
    db.record(pack);
    db.record(entry('b', { ...attributes({ 'items per pack': 2 }), title: '3-pack ' + base.title }));
    assert.equal(db.catalog.products()[0]!.identity.variant.packSize, 2);
    assert.equal(db.catalog.review()[0]!.reason, 'variant_conflict');
    assert.equal(db.catalog.members(1).length, 1);
  } finally { db.close(); }
});

test('bounded legacy recheck keeps seller histories, skips manual links and rolls back an interrupted page', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-veto-'));
  const file = join(dir, 'test.sqlite');
  const db = new Ledger(file, sources);
  const raw = new DatabaseSync(file);
  t.after(() => { raw.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const id of ['a', 'b', 'c', 'd']) db.record(entry(id, {}));
  const manual = db.catalog.correct(3, db.catalog.decisions(3)[0]!.decisionId, 1);
  // Emulate earlier decisions that lacked the retained variant and lot flags.
  raw.exec(`
    UPDATE observations SET snapshot=json_set(snapshot,'$.specs.attributes."product.revision"','A') WHERE id IN (2,3);
    UPDATE observations SET snapshot=json_set(snapshot,'$.lotSize',3) WHERE id=4;
  `);
  const first = db.catalog.recheck({ limit: 2 });
  assert.equal(first.nextAfter, 2);
  assert.deepEqual(first.flagged.map(f => [f.offerId, f.reason, f.reviewId]), [[2, 'variant_conflict', null]]);
  const next = db.catalog.recheck({ after: first.nextAfter! });
  assert.equal(next.checked, 1);
  assert.equal(next.nextAfter, null);
  assert.equal(next.flagged[0]?.reason, 'mixed_offer');
  assert.throws(() => db.catalog.recheck({ limit: 101 }), RangeError);
  assert.equal(db.catalog.members(1).length, 4);
  raw.exec(`CREATE TRIGGER interrupt_recheck BEFORE INSERT ON product_decisions WHEN NEW.offer_id = 4
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END;`);
  assert.throws(() => db.catalog.recheck({}, true), /interrupted/);
  assert.equal(db.catalog.members(1).length, 4);
  raw.exec('DROP TRIGGER interrupt_recheck');
  const result = db.catalog.recheck({}, true);
  assert.equal(result.checked, 3);
  assert.deepEqual(result.flagged.map(f => f.offerId), [2, 4]);
  assert.equal(db.catalog.recheck({}, true).flagged.length, 0);
  assert.equal(db.catalog.members(1).length, 2);
  assert.equal(db.catalog.review().length, 2);
  assert.equal(db.catalog.decisions(2).length, 2);
  assert.equal(db.history(2).items.length, 1);
  assert.throws(() => db.catalog.correct(2, result.flagged[0]!.decisionId, 1), /Stale/);
  db.catalog.correct(2, result.flagged[0]!.reviewId!, 1);
  assert.equal(db.catalog.members(1).length, 3);
  db.record(entry('c-confirmed', { externalId: 'c', ...revision('A') }, at + 300));
  // Same evidence under a newer parser alone does not supersede a correction.
  assert.equal(db.catalog.decisions(3).at(-1)!.decisionId, manual);
  db.record(entry('c-update', { externalId: 'c', ...revision('B') }, at + 600));
  assert.equal(db.catalog.decisions(3).at(-1)!.reason, 'operator_evidence_changed');
});

test('a legacy key born from a mixed lot cannot attract more automatic members', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-origin-'));
  const file = join(dir, 'test.sqlite');
  const db = new Ledger(file, sources);
  const raw = new DatabaseSync(file);
  t.after(() => { raw.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.record(entry('a', {}));
  raw.exec("UPDATE observations SET snapshot=json_set(snapshot,'$.isLot',json('true')) WHERE id=1");
  db.record(entry('b', {}));
  assert.equal(db.catalog.members(1).length, 1);
  assert.equal(db.catalog.review()[0]!.reason, 'origin_evidence_changed');
  db.catalog.recheck({}, true);
  assert.equal(db.catalog.members(1).length, 0);
  assert.equal(db.history(1).items.length, 1);
});
