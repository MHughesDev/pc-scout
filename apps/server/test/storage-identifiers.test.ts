import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { identifiers, itemToken, reconcile, refreshIdentifiers } from '../src/market/storage/identifiers.js';
import { installStorage, loadStorage } from '../src/market/storage/store.js';
import { registerStorage } from '../src/market/storage/routes.js';
import { bundledStorage, page, sha } from '../src/market/storage/release.js';

const publication = '2027-01-02T03:00:00-08:00';
const now = Date.parse('2027-01-02T20:00:00Z');
const sample = { category: 'nvme', name: 'Test 1TB', capacity_gb: 1000, price_usd: 150,
  price_per_unit_usd: 150, unit: 'TB', seller: 'Amazon', last_checked: publication,
  url: 'https://www.amazon.com/dp/B000000001?tag=unwanted' };
const source = {
  name: '1TB.us storage price per terabyte index', url: page, license: 'CC BY 4.0',
  license_url: 'https://creativecommons.org/licenses/by/4.0/', updated: publication,
  scope: 'New retail listings from known US retailers only. No used or marketplace listings.',
  unit_note: 'price_per_unit_usd is USD per TB (decimal) for storage and USD per GB for RAM; price_usd includes listed shipping, not tax.',
  rows: 1, items: [sample],
};

test('the real licensed snapshot has 240 scoped IDs, a two-title alias and no inferred IDs for other dates', async t => {
  const app = Fastify();
  t.after(() => app.close());
  registerStorage(app, null);
  const book = loadStorage(null);
  const rows = book.rows.filter(row => row.date === book.meta.through);
  const scoped = identifiers(null, book.meta.through, rows)!;
  const { checked, matched, identified, distinct, conflicting } = scoped.coverage;
  assert.deepEqual([checked, matched, identified, distinct, conflicting], [book.meta.published, 248, 241, 240, 0]);
  assert.equal(new Set([...scoped.byRow.keys()].map(row => row.seller)).size, 8);
  assert.throws(() => identifiers(null, book.meta.through, [...rows].reverse()));
  const shared = [...scoped.byRow.values()].filter(entry => entry.shared);
  assert.equal(shared.length, 2);
  const path = '/api/market/storage?q=' + shared[0]!.token;
  const result = (await app.inject(path)).json();
  assert.equal(result.total, 2);
  assert.equal(result.items[0].identifier.token, result.items[1].identifier.token);
  assert.equal(result.coverage.observations, 6483);
  assert.equal((await app.inject(path + '&date=2026-12-31')).json().total, 0);
  assert.doesNotMatch(JSON.stringify(result), /amazon\.com|[?&]tag=/);
});

test('a known seller, exact product path and consistent variant are mandatory', () => {
  assert.equal(itemToken('Amazon', sample.url), 'B000000001');
  for (const url of [sample.url.replace('https:', 'http:'), sample.url.replace('www.', 'private@www.'),
    sample.url.replace('.com', '.com.invalid'), sample.url + '&variant=2', sample.url + '#fragment']) {
    assert.equal(itemToken('Amazon', url), undefined);
  }
  assert.equal(itemToken('Walmart', sample.url), undefined);
  const url = 'https://www.bestbuy.com/site/example/1234567.p';
  assert.equal(itemToken('Best Buy', url + '?skuId=1234567'), '1234567');
  assert.equal(itemToken('Best Buy', url + '?skuId=1234568'), undefined);
  assert.equal(itemToken('Best Buy', 'https://www.bestbuy.com/product/family/J123456789'), undefined);
});

test('only a matching licensed publication can supplement an existing sample, once per day across writers', async t => {
  t.mock.method(Date, 'now', () => now);
  const folder = mkdtempSync(join(tmpdir(), 'pc-ids-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const base = bundledStorage();
  const bytes = Buffer.concat([base.bytes, Buffer.from('2027-01-02,nvme,Test 1TB,1000,150.00,150.00,TB,Amazon\r\n')]);
  installStorage({ bytes, meta: { through: '2027-01-02', published: publication, collected: now,
    digest: sha(bytes), count: 6544 } }, folder);
  const book = loadStorage(folder);
  for (const patch of [{ license: 'NC' }, { rows: 2 }, { updated: '2027-01-01' }, { items: [{ ...sample, price_usd: 149 }] },
    { items: [{ ...sample, last_checked: '2027-01-01' }] }]) {
    assert.throws(() => reconcile({ ...source, ...patch }, book, now));
  }
  const requests: string[] = [];
  const request = async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(init?.redirect, 'error');
    requests.push(String(url));
    return String(url).endsWith('robots.txt') ? new Response('User-agent: *\nAllow: /') : Response.json(source);
  };
  const results = await Promise.all([refreshIdentifiers(folder, request), refreshIdentifiers(folder, request)]);
  assert.deepEqual(results.map(r => r.status), ['updated', 'skipped']);
  assert.deepEqual(requests, ['https://1tb.us/robots.txt', page + '1tb-prices.json']);
  const app = Fastify();
  t.after(() => app.close());
  registerStorage(app, folder);
  const result = (await app.inject('/api/market/storage')).json();
  assert.equal(result.items[0].identifier.token, 'B000000001');
  assert.doesNotMatch(JSON.stringify(result), /unwanted|amazon\.com/);
  writeFileSync(join(folder, 'ids-2027-01-02.json'), 'invalid');
  const reopened = Fastify();
  t.after(() => reopened.close());
  registerStorage(reopened, folder);
  const after = (await reopened.inject('/api/market/storage')).json();
  assert.equal(after.total, 1);
  assert.equal(after.identifierWarning, true);
  assert.equal(after.items[0].identifier, undefined);
});

test('policy denial stops ahead of the licensed export', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-deny-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const calls: string[] = [];
  await assert.rejects(refreshIdentifiers(folder, async url => {
    calls.push(String(url));
    return new Response('User-agent: *\nDisallow: /data/');
  }), /policy/);
  assert.deepEqual(calls, ['https://1tb.us/robots.txt']);
});
