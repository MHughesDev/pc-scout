import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { retailStatus } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { importRetailFile } from '../src/inventory/retail-file.js';
import { prepareRetailImport, retailArguments } from '../src/inventory/retail-import.js';

const scope = {
  source: 'memoryc-us', supplier: 'authorized_1', host: 'www.memoryc.com', kind: 'part', region: 'US',
  currency: 'USD', rights: 'collection-comparison-and-history', 'observed-at': '2025-12-01T12:00:00Z',
};
const time = Date.parse(scope['observed-at']);
const header = 'id,title,link,price,availability,shipping,mpn,sku,gtin,sale_price,sale_price_effective_date\n';
const item = '001,32GB DDR5 memory,https://www.memoryc.com/products/kit?utm_source=omit,110 USD,in_stock,US:::5 USD,' +
  'KIT-32,0003,036000291452,95 USD,2025-12-01/2025-12-02\n';
const feed = header + item;

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'scout-retail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'merchant.csv');
  const database = join(dir, 'inventory.sqlite');
  writeFileSync(file, feed);
  const run = (patch: Partial<typeof scope> = {}, apply = true) => importRetailFile([
    file, ...Object.entries({ ...scope, ...patch }).map(([k, v]) => '--' + k + '=' + v),
    ...(apply ? ['--apply'] : []),
  ], database);
  return { file, database, run };
}

test('preview and rejected files never create a database or issue requests', t => {
  const { run, file, database } = setup(t);
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network'); });
  assert.equal(run({}, false).status, 'no writes');
  assert.throws(() => run({ rights: 'preview-only' }), /permission/);
  writeFileSync(file, feed + item.replace('001,', '002,').replace('110 USD', '110 EUR'));
  assert.throws(() => run(), /rejected_rows/);
  writeFileSync(file, feed + item.replace('95 USD', '90 USD'));
  assert.throws(() => run(), /duplicate/);
  writeFileSync(file, Buffer.from([0xff]));
  assert.throws(() => run());
  writeFileSync(file, Buffer.alloc(8 * 1024 * 1024 + 1));
  assert.throws(() => run(), /file_size/);
  assert.equal(network.mock.callCount(), 0);
  assert.equal(existsSync(database), false);
});

test('rejects ambiguous command options, wrong scope, malformed dates and mixed kinds', () => {
  for (const args of [['https://www.memoryc.com/feed'], ['in', '--q=DDR5'], ['in', '--source=a', '--source=b'],
    ['in', '--apply', '--apply'], ['in', '--apply', '--kind=pc']]) assert.throws(() => retailArguments(args));
  for (const patch of [
    { source: 'bestbuy' }, { source: 'unknown' }, { host: 'memoryc.com' }, { supplier: 'seller@email.invalid' },
    { region: 'CA' }, { currency: 'CAD' }, { kind: 'pc' }, { kind: 'any' }, { until: scope['observed-at'] },
    { 'observed-at': '2025-02-29T12:00:00Z' }, { 'observed-at': '2025-12-01T12:00:01Z' },
    { 'observed-at': '2025-12-01' }, { rights: '' },
  ]) assert.throws(() => prepareRetailImport({ ...scope, ...patch }, feed, time));
  for (const bad of [header, feed + item, feed.replace('www.memoryc.com', 'www.memoryc.com.invalid'),
    feed.replace('001,', 'private@example.invalid,'), feed + item.replace('001,', '002,').replace('32GB DDR5 memory', 'Gaming PC RTX 4060 32GB DDR5')]) {
    assert.throws(() => prepareRetailImport(scope, bad));
  }
});

test('seller-scoped marketplace identities and complete-system classification follow PC-16', () => {
  const options = { ...scope, source: 'newegg-ca', host: 'www.newegg.ca', region: 'CA', currency: 'CAD', kind: 'pc' };
  const table = 'id\ttitle\tlink\tprice\tseller_id\n';
  const row = 'pc01\tGaming PC RTX 4060 32GB DDR5\thttps://www.newegg.ca/p/N82E10000000\t800 CAD\t';
  const prepared = prepareRetailImport(options, table + row + 's1\n' + row + 's2\n');
  assert.deepEqual(prepared.rows.map(r => r.externalId), ['s1:pc01', 's2:pc01']);
  assert.equal(prepared.rows[0]?.identifiers?.sku, 'N82E10000000');
  assert.equal(prepared.rows[0]?.kind, 'pc');
  assert.throws(() => prepareRetailImport(options, table + row + '\n'));
});

test('stores acquisition-time sale, shipping and identifiers with stable replay, late history and no live effects', t => {
  const { run, file, database } = setup(t);
  const status = retailStatus(scope.source);
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network'); });
  const first = run();
  assert.equal(first.id, 'import-retail-memoryc-us-authorized_1');
  assert.equal(first.observed, 1);
  assert.equal(run({ 'observed-at': '2025-12-01T12:00:00.000Z' }).status, 'replay');
  assert.equal(run({ 'observed-at': '2025-11-30T12:00:00Z' }).observed, 1);
  writeFileSync(file, feed.replace('95 USD', '80 USD'));
  assert.throws(() => run(), /conflicting_snapshot/);
  writeFileSync(file, feed.replace('32GB DDR5 memory', 'Gaming PC RTX 4060 32GB DDR5'));
  assert.throws(() => run({ kind: 'pc' }), /changed_kind/);

  const ledger = new Ledger(database, new Set());
  try {
    assert.equal(ledger.summary().offers, 1);
    assert.equal(ledger.summary().observations, 2);
    const row = ledger.inventory({ provider: first.id }, time).items[0]!;
    assert.equal(row.externalId, '001');
    assert.equal(row.observedMs, time);
    assert.equal(row.lifecycle?.state, 'unknown');
    assert.equal(row.data.price.amount, 95);
    assert.equal(row.data.originalPrice?.amount, 110);
    assert.equal(row.data.delivered?.amount, 100);
    assert.equal(row.data.identifiers?.mpn, 'KIT-32');
    assert.equal(row.data.identifiers?.sku, '0003');
    assert.equal(row.data.identifiers?.gtin, '036000291452');
    assert.doesNotMatch(row.data.url, /utm_|omit/);
    assert.deepEqual(ledger.history(row.offerId).items.map(i => i.data.price.amount), [95, 110]);
    assert.deepEqual(ledger.quality(7, time).providers, []);
  } finally { ledger.close(); }
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    for (const table of ['alert_events', 'scheduled_requests', 'saved_searches', 'provider_quality']) {
      assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n, 0);
    }
  } finally { db.close(); }
  assert.deepEqual(retailStatus(scope.source), status);
  assert.equal(network.mock.callCount(), 0);
});

test('persists every eligible row beyond the preview limit and replays independent of file order', t => {
  const { run, file, database } = setup(t);
  const rows = Array.from({ length: 501 }, (_, i) => item.replace('001,', 'id' + i + ',').replace('/kit?', '/kit' + i + '?'));
  writeFileSync(file, header + rows.join(''));
  assert.equal(run().observed, 501);
  writeFileSync(file, header + rows.reverse().join(''));
  assert.equal(run().status, 'replay');
  const ledger = new Ledger(database, new Set());
  try { assert.equal(ledger.summary().observations, 501); }
  finally { ledger.close(); }
});

test('merchant groups use scoped IDs, suppress seller payloads and disappear on deletion', async t => {
  const { run, file, database } = setup(t);
  run();
  const table = 'id\ttitle\tlink\tprice\tseller_id\n';
  const row = 'pc01\tGaming PC RTX 4060 32GB DDR5\thttps://www.newegg.ca/p/N82E10000000\t800 CAD\t';
  const options = { source: 'newegg-ca', host: 'www.newegg.ca', region: 'CA', currency: 'CAD', kind: 'pc' };
  writeFileSync(file, table + row + 'inside1\n' + row + 'inside2\n' + row.replace('pc01', 'pc02') + 'inside2\n');
  run(options);
  const db = new Ledger(database, new Set());
  t.after(() => db.close());
  const h = await db.measure();
  assert.deepEqual([h.sellerListings, h.uniqueSellers, h.directStores], [4, 3, 1]);
  assert.doesNotMatch(JSON.stringify(h), /inside[12]/);
  assert.equal(h.savedDay, 0);
  const { forgetOffer } = await import('../src/inventory/maintenance.js');
  const edits = new DatabaseSync(database);
  edits.exec('PRAGMA foreign_keys=ON');
  forgetOffer(edits, 2, 2, () => {});
  edits.close();
  const next = await db.measure();
  assert.deepEqual([next.sellerListings, next.uniqueSellers], [3, 2]);
});
