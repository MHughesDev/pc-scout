import assert from 'node:assert/strict';
import test from 'node:test';
import { relationships, normalizeLabel, type Relationship } from '../src/inventory/makers/relationships.js';

const query = { label: 'Kingston FURY', day: '2026-12-31', category: 'memory' as const, mpn: 'KIT-01', region: 'US' };
const rename: Relationship = {
  id: 'example', version: 1, kind: 'rename', categories: ['memory'], label: '杉木', related: 'New Maker',
  source: 'https://example.org/archive', from: '2025-12-31', until: '2026-12-31',
};

test('maker hints require exact dates, category, region and directed label evidence', () => {
  assert.equal(relationships(query).edges[0]!.related, 'Kingston');
  assert.equal(relationships({ ...query, category: 'headset' }).edges.length, 0);
  assert.equal(relationships({ ...query, day: '2021-05-31' }).edges.length, 0);
  assert.equal(relationships({ ...query, label: 'Kingston' }).edges.length, 0);
  assert.throws(() => relationships({ ...query, day: '2026-02-30' }));
  const input = { ...query, label: '杉木' };
  const oem = { ...rename, version: 2, kind: 'oem' as const, region: 'US', mpn: 'KIT-01', related: 'Plant' };
  assert.equal(relationships(input, [rename, oem]).ambiguous, true);
  for (const changed of [{ region: 'CA' }, { mpn: 'KIT01' }, { day: '2027-01-01' }]) {
    assert.deepEqual(relationships({ ...input, ...changed }, [oem]).edges, []);
  }
  assert.throws(() => relationships(input, [{ ...oem, mpn: undefined }]));
  assert.throws(() => relationships(input, [{ ...oem, source: 'https://example.org/path?key=bad' }]));
  assert.throws(() => relationships(input, [rename, rename]));
  assert.equal(normalizeLabel('cafe\u0301'), normalizeLabel('café'));
  assert.notEqual(normalizeLabel('straße'), normalizeLabel('strasse'));
});

import { tradeCodes, sellerCandidate } from '../src/inventory/makers/identifiers.js';
import { manufacturerKey } from '../src/inventory/identity.js';

test('GTIN aliases preserve leading zeros and veto mixed, invalid or compressed codes', () => {
  const codes = tradeCodes({ gtin: '00036000291452', upc: '036000291452', ean: '0036000291452' });
  assert.deepEqual(codes, { invalid: [], conflict: false, valid: ['00036000291452'], gtin: '00036000291452' });
  assert.equal(tradeCodes({ upc: '036000291452', ean: '4006381333931' }).gtin, undefined);
  assert.equal(tradeCodes({ upc: '036000291452', ean: '4006381333930' }).gtin, undefined);
  assert.deepEqual(tradeCodes({ upc: '96385074' }).invalid, ['upc']);
  assert.equal(tradeCodes({ gtin: '96385074' }).gtin, '00000096385074');
  assert.equal(tradeCodes({ upc: '4260052190043' }).gtin, '04260052190043');
});

test('seller scopes are opaque and distinct from exact manufacturer keys', () => {
  const ids = { sku: 'BN501' }, scope = { seller: '01', provider: 'shop', region: 'US' };
  const key = sellerCandidate(ids, scope);
  assert.ok(key);
  assert.equal(sellerCandidate(ids), undefined);
  for (const change of [{ seller: '02' }, { provider: 'other' }, { region: 'CA' }]) {
    assert.notEqual(sellerCandidate(ids, { ...scope, ...change }), key);
  }
  assert.ok(manufacturerKey('be quiet!', 'BN501'));
  assert.notEqual(manufacturerKey('be quiet!', 'BN501'), manufacturerKey('be quiet', 'BN501'));
  assert.notEqual(manufacturerKey('杉木', 'KIT-01'), manufacturerKey('杉木', 'KIT01'));
  assert.equal(manufacturerKey('café', 'KIT-01'), manufacturerKey('cafe\u0301', 'kit-01'));
});

import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { preview } from '../src/inventory/makers/preview.js';
import { Ledger } from '../src/inventory/ledger.js';
import { run, sources } from './valuation-fixture.js';

test('review shows changed keys, alias collisions, invalid codes and protected manual links without writing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'maker-'));
  const file = join(dir, 'test.db'), ledger = new Ledger(file, sources), db = new DatabaseSync(file);
  t.after(() => { db.close(); ledger.close(); rmSync(dir, { recursive: true }); });
  const first = { structured: { brand: 'Kingston' }, identifiers: { mpn: 'K-100', upc: '036000291452' } };
  const second = { structured: { brand: 'Kingston FURY' }, identifiers: { mpn: 'K-100', ean: '4006381333931' } };
  ledger.record(run('a', first));
  ledger.record(run('b', second));
  ledger.record(run('c', { ...second, identifiers: first.identifiers }));
  ledger.record(run('d', { ...first, identifiers: { upc: '036000291453' } }));
  assert.equal(ledger.catalog.review().find(r => r.offerId === 3)?.reason, 'conflicting_aliases');
  ledger.catalog.correct(3, ledger.catalog.decisions(3)[0]!.decisionId, 2);
  db.exec("UPDATE product_decisions SET evidence=json_set(evidence,'$.identity.keys',json('[]')) WHERE offer_id=1");
  const before = db.prepare('SELECT total_changes() AS count').get();
  const result = preview(db, 0, 3);
  assert.equal(result.changed, 1);
  assert.equal(result.nextAfter, 3);
  assert.equal(result.rows[1]!.collision, true);
  assert.deepEqual(result.rows[1]!.alternate, [1]);
  assert.equal(result.rows[1]!.disposition, 'review');
  assert.equal(result.rows[2]!.disposition, 'manual_preserved');
  assert.equal(preview(db, 3).invalidCodes, 1);
  assert.throws(() => preview(db, 0, 101));
  assert.doesNotMatch(JSON.stringify(result), /036000291452|K-100|merchant.org/);
  assert.deepEqual(db.prepare('SELECT total_changes() AS count').get(), before);
  assert.equal(ledger.catalog.decisions(3).at(-1)!.reason, 'operator_linked');
});
