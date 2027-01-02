import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { localServer } from '../src/access.js';
import { exclusive } from '../src/market/catalog/store.js';
import { credit, download, metadata, sources, validate } from '../src/components/gpu-cloud/release.js';
import { append, changes, openEdition, refresh, unpack } from '../src/components/gpu-cloud/store.js';
import { gpuCloudRoutes } from '../src/components/gpu-cloud/routes.js';

const base = openEdition();
const noop = async () => {};
const now = () => Date.parse('2027-01-02T03:00:00Z');

test('reopened paired edition preserves distinct memory capacities, missing values and aggregate rental units', () => {
  const counts = validate(base);
  assert.deepEqual([counts.models, counts.variants, counts.rentalModels, counts.modelWeeks,
    counts.weeks, counts.rates], [126, 132, 120, 5123, 87, 18358]);
  assert.equal(counts.missingFormFactors, 122);
  assert.equal(counts.unspecifiedReservationTerms, 553);
  assert.equal(base.prices.meta.unit, 'USD per GPU per hour');
  assert.equal(base.models.data[0]!.form_factor, null);
  const diff = changes(base, openEdition());
  assert.deepEqual(diff.rates, { added: 0, revised: 0, droppedFromView: 0, unchanged: 18358 });
  assert.deepEqual(diff.variants, { added: 0, revised: 0, droppedFromView: 0, unchanged: 132 });
  assert.throws(() => unpack(Buffer.from([1]), 'wrong'), /digest/);
});

test('schema changes, incomplete input, duplicate keys, bad units and stale candidates cannot be accepted', () => {
  const copy = structuredClone(base);
  const model = copy.models.data[0]!, rate = copy.prices.data[0]!;
  function reject(target: object, update: object, reason: RegExp) {
    const original = { ...target };
    Object.assign(target, update);
    assert.throws(() => validate(copy), reason);
    Object.assign(target, original);
  }
  reject(copy.models.meta, { license: 'Restricted' }, /license/);
  reject(copy.prices.header, { rows: 10 }, /incomplete/);
  reject(copy.prices.meta, { unit: 'USD per month' }, /unit/);
  reject(copy, { collectedAt: Date.parse('2027-01-15') }, /date/);
  reject(model.memory, { capacity_gb: '80 GB' }, /units/);
  reject(model, { compute: { fp16: { dense_tops: 20 } } }, /schema/);
  reject(rate, { provider_count: 0 }, /range/);
  reject(rate, { date: '2026-09-01' }, /week/);
  reject(rate, { reservation_months: -1 }, /commitment/);
  reject(copy.models.data, { 1: model }, /identity/);
  reject(copy.prices.data, { 1: rate }, /duplicate/);
});

test('check both licensed distributions before requesting either file, observe policy, deadlines and caps', async () => {
  const s = sources.models;
  const make = (url: string) => '<script type="application/ld+json">' + JSON.stringify({
    '@graph': [{ '@type': 'Dataset', name: s.name, url: s.page, license: credit.licenseUrl,
      creator: { name: 'GetDeploying' }, isAccessibleForFree: true, dateModified: '2026-12-28',
      distribution: [{ encodingFormat: 'application/json', contentUrl: url }] }],
  }) + '</script>gpu_slug</code> (132 rows).';
  assert.deepEqual(metadata(make(s.url), s), { date: '2026-12-28', rows: 132 });
  assert.throws(() => metadata(make(sources.prices.url), s), /terms/);
  assert.throws(() => metadata(make(s.url).replace(credit.licenseUrl, 'restricted'), s), /terms/);
  const calls: string[] = [];
  const policy = 'User-agent: *\nDisallow: /api/';
  await assert.rejects(download(async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    return new Response(calls.length === 1 ? policy : make(s.url));
  }, new AbortController().signal, now, noop), /terms/);
  assert.equal(calls.length, 3);
  const run = (data: string) => download(async () => new Response(data), new AbortController().signal, now, noop);
  await assert.rejects(run('User-agent: *\nDisallow: /dataset/gpu-prices/'), /robots/);
  await assert.rejects(run('a'.repeat(512001)), /size limit/);
  await assert.rejects(download(async () => new Response(''), AbortSignal.abort(), now, noop), /timeout/);
});

test('new snapshots are atomic, replay adds zero, same-date contradictions and interrupted writes preserve the pair', t => {
  const folder = mkdtempSync(join(tmpdir(), 'gpu-cloud-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const newer = structuredClone(base);
  newer.prices.header.date = newer.prices.meta.last_snapshot = '2027-01-02';
  newer.prices.header.sha256 = '1'.repeat(64);
  newer.prices.data[0]!.offering_count++;
  assert.throws(() => exclusive(folder, db => { append(db, newer); throw Error('interrupted'); }), /interrupted/);
  assert.equal(openEdition(folder).prices.header.date, '2027-01-01');
  const result = exclusive(folder, db => append(db, newer));
  assert.equal(result.rates.revised, 1);
  assert.equal(result.rates.added, 0);
  assert.equal(openEdition(folder).prices.data[0]!.offering_count, newer.prices.data[0]!.offering_count);
  assert.equal(exclusive(folder, db => append(db, newer)).stored, false);
  newer.prices.data[0]!.offering_count++;
  assert.throws(() => exclusive(folder, db => append(db, newer)), /conflicting/);
  assert.throws(() => exclusive(folder, db => append(db, base)), /Stale/);
  assert.equal(openEdition(folder).prices.header.date, '2027-01-02');
});

test('publisher pause survives process reopen and prevents the next UTC day attempt', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'gpu-cloud-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let calls = 0;
  const request = async () => {
    calls++;
    return new Response('', { status: 429, headers: { 'Retry-After': '172800' } });
  };
  await assert.rejects(refresh(folder, { request, now, wait: noop }));
  assert.equal((await refresh(folder, { request, now: () => now() + 86400000, wait: noop })).status, 'deferred');
  assert.equal(calls, 1);
});

test('GPU route has separate variant and rate pages, precise commitments, attribution and bounded filters', async t => {
  const app = localServer();
  gpuCloudRoutes(app);
  t.after(() => app.close());
  const query = (s: string) => app.inject('/api/components/gpu-cloud?' + s);
  const models = (await query('q=A100')).json();
  assert.equal(models.total, 4);
  assert.equal(models.credit.licenseUrl, credit.licenseUrl);
  assert.deepEqual(models.items.map((r: any) => r.memory.capacity_gb).sort(), [40, 40, 80, 80]);
  const rates = (await query('q=A100&view=rates&billing=RESERVATION&months=12&limit=2')).json();
  assert.ok(rates.total >= 2);
  assert.equal(rates.items.length, 2);
  assert.equal(rates.unit, 'USD per GPU per hour');
  assert.ok(rates.items.every((r: any) => r.reservation_months === 12 && r.form_factor === undefined));
  assert.equal((await query('view=rates&week=2026-12-28&limit=1')).json().items[0].date, '2026-12-28');
  for (const bad of ['limit=51', 'offset=-1', 'q=a&q=b', 'billing=SPOT', 'view=rates&week=2026-09-01',
    'view=rates&months=0', 'view=rates&billing=BAD', 'view=offers']) assert.equal((await query(bad)).statusCode, 400, bad);
});

test('both files must reconcile with the row totals and update dates on their own dataset pages', async () => {
  // Use a local rendering of the actual published records. Whitespace differs,
  // so only data and metadata are compared, never the raw input digests.
  const replies = new Map<string, string>();
  for (const key of ['models', 'prices'] as const) {
    const { meta, data, header } = base[key];
    const source = sources[key];
    const dataset = { '@type': 'Dataset', name: source.name, url: source.page, license: credit.licenseUrl,
      creator: { name: 'GetDeploying' }, isAccessibleForFree: true, dateModified: header.date,
      distribution: [{ encodingFormat: 'application/json', contentUrl: source.url }] };
    replies.set(source.page, '<script type="application/ld+json">' + JSON.stringify({ '@graph': [dataset] }) +
      '</script>gpu_slug</code> (' + data.length.toLocaleString('en-US') + ' rows).');
    replies.set(source.url, JSON.stringify({ meta, data }));
  }
  const calls: string[] = [];
  const get = async (url: Parameters<typeof fetch>[0]) => {
    calls.push(String(url));
    return new Response(replies.get(String(url)) ?? 'User-agent: *\nDisallow: /api/');
  };
  const edition = await download(get, new AbortController().signal, now, noop);
  assert.equal(calls.length, 5);
  assert.deepEqual(edition.models.data, base.models.data);
  assert.deepEqual(edition.prices.data, base.prices.data);
  replies.set(sources.prices.page, replies.get(sources.prices.page)!.replace('18,358', '18,359'));
  await assert.rejects(download(get, new AbortController().signal, now, noop), /incomplete/);
});
