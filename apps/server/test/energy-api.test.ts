import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { localServer } from '../src/access.js';
import { downloadEnergy, type RequestResult } from '../src/energy/api.js';
import { collectEnergy, readEdition } from '../src/energy/edition.js';
import { registerEnergy } from '../src/energy/routes.js';
import { datasets, ids, license, publisher, type Dataset } from '../src/energy/snapshot.js';

const day = 86_400_000;
const base = Date.UTC(2027, 0, 8);
const date = (time: number) => new Date(time).toUTCString();
function folder(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'pc-scout-energy-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function source(change?: (n: number, text: string, headers: Headers) => string | Response) {
  let now = base;
  const requests: RequestResult[] = [];
  const waits: number[] = [];
  const request: typeof fetch = async (url, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    const u = new URL(String(url));
    assert.equal(u.origin, 'https://data.energystar.gov');
    const id = u.pathname.split('/').at(-1)!.replace('.json', '') as Dataset;
    const headers = new Headers({ Date: date(now), 'Last-Modified': date(base - 60_000),
      'Content-Type': 'application/json', 'x-soda2-data-out-of-date': 'false' });
    let text = '';
    if (u.pathname === '/robots.txt') {
      text = 'User-agent: *\nCrawl-delay: 1.5\nDisallow: /private';
      headers.set('Content-Type', 'text/plain');
    } else {
      assert.ok(ids.includes(id));
      if (u.pathname === '/api/views/' + id) {
        text = JSON.stringify({ id, name: 'ENERGY STAR Certified ' + datasets[id], provenance: 'official',
          category: 'Active Specifications', publicationStage: 'published',
          metadata: { custom_fields: { 'Common Core': { License: license, Publisher: publisher } } },
          columns: ['pd_id', 'brand_name', 'model_number', 'markets'].map(key =>
            ({ fieldName: key, name: key, dataTypeName: 'text' })) });
      } else if (u.searchParams.get('$select') === 'count(*) as total') text = '[{"total":"1"}]';
      else {
        assert.equal(u.search, '?$limit=10000');
        text = JSON.stringify([{ pd_id: String(9000000 + ids.indexOf(id)), brand_name: 'Example',
          model_number: id, markets: 'United States' }]);
      }
    }
    const body = change?.(requests.length, text, headers) ?? text;
    return body instanceof Response ? body : new Response(body, { headers });
  };
  return { request, now: () => now, requests, waits, advance: (ms: number) => { now += ms; },
    wait: async (ms: number) => { waits.push(ms); now += ms; }, guard: () => {}, pause: () => {} };
}

async function query(path?: string) {
  const app = localServer();
  try {
    registerEnergy(app, path);
    return await app.inject('/api/specifications?us=true');
  } finally { await app.close(); }
}

test('all seven EPA reads share one daily slot and back off before every request after policy', async t => {
  const root = folder(t);
  const run = source();
  const one = await collectEnergy(root, run);
  assert.equal(one.status, 'staged');
  assert.equal(run.requests.length, 22);
  assert.deepEqual(run.waits, Array(21).fill(1500));
  assert.deepEqual(one.tables.map(t => t.id), ids);
  assert.equal(one.added, 7);
  assert.equal(one.tables.reduce((n, t) => n + t.removed, 0), 9262);
  const first = join(root, one.edition);
  assert.equal(readEdition(first).length, 7);
  assert.equal((await query(first)).json().total, 7);
  const second = source();
  assert.equal((await collectEnergy(root, second)).status, 'deferred');
  assert.equal(second.requests.length, 0);
  second.advance(day);
  const replay = await collectEnergy(root, second);
  assert.equal(replay.status, 'unchanged');
  assert.equal(replay.added, 0);
  assert.equal(replay.edition, one.edition);
  assert.equal(readdirSync(root).filter(n => !n.startsWith('.')).length, 1);

  const update = source((n, text, headers) => {
    headers.set('Last-Modified', date(base + day));
    return n === 4 ? text.replace('Example', 'Updated') : text;
  });
  update.advance(2 * day);
  const three = await collectEnergy(root, update);
  assert.equal(three.status, 'staged');
  assert.equal(three.tables[0]!.changed, 1);
  assert.equal(three.added, 0);
  const current = join(root, three.edition);
  assert.equal((await query(current)).json().items[0].row.brand_name, 'Updated');
  writeFileSync(join(current, ids[0] + '.br'), 'corrupt');
  assert.equal((await query(current)).statusCode, 503);
  assert.equal((await query(first)).json().items[0].row.brand_name, 'Example');
  assert.equal((await query()).json().total, 9107);
});

test('reject blocked paths in advance, changed license, stale, inconsistent, oversized or incomplete tables', async () => {
  for (const [step, effect] of [
    [1, (s: string) => s + '\nDisallow: /resource/t2v6-g4nf.json'],
    [1, (s: string) => s + '\nCrawl-delay: 500'],
    [1, () => new Response(null, { status: 302 })],
    [2, (s: string) => s.replace(license, 'other')],
    [2, (s: string, h: Headers) => { h.set('age', '5'); return s; }],
    [2, (s: string, h: Headers) => { h.set('date', date(base - 2 * day)); return s; }],
    [3, () => '[{"total":"10000"}]'],
    [4, (s: string, h: Headers) => { h.set('content-length', '7500001'); return s; }],
    [4, (s: string, h: Headers) => { h.set('x-soda2-data-out-of-date', 'true'); return s; }],
    [4, (s: string, h: Headers) => { h.set('last-modified', date(base - day)); return s; }],
    [4, (s: string) => s.replace('model_number', 'unreviewed')],
    [4, (s: string) => s.replace(']', ',' + s.slice(1).replace('9000000', '9999999'))],
  ] as const) {
    const run = source((n, text, headers) => n === step ? effect(text, headers) : text);
    await assert.rejects(downloadEnergy(run));
    assert.equal(run.requests.length, step);
  }
});

test('a late interruption or bad table never commits a partial edition, and cooldown survives restart', async t => {
  const root = folder(t);
  const bad = source((n, text) => n === 22 ? text.replace('9000006', '9000004') : text);
  await assert.rejects(collectEnergy(root, bad), /cross-table/);
  assert.deepEqual(readdirSync(root), ['.catalog.sqlite']);
  const limited = source(() => new Response(null, { status: 429, headers: { 'Retry-After': '172800' } }));
  limited.advance(day);
  await assert.rejects(collectEnergy(root, limited), /refusal/);
  const next = source();
  next.advance(2 * day);
  assert.equal((await collectEnergy(root, next)).status, 'deferred');
  assert.equal(next.requests.length, 0);
  const abort = new AbortController();
  const interrupted = source((n, text) => { if (n === 22) abort.abort(); return text; });
  interrupted.advance(3 * day);
  await assert.rejects(collectEnergy(root, { ...interrupted, signal: abort.signal }));
  assert.equal(interrupted.requests.length, 22);
  assert.deepEqual(readdirSync(root), ['.catalog.sqlite']);
});

test('late stale editions and conflicting same-time corrections leave the active data intact', async t => {
  const root = folder(t);
  const run = source();
  const first = await collectEnergy(root, run);
  assert.equal(first.status, 'staged');
  const sameTime = source((n, text) => n === 4 ? text.replace('Example', 'Changed') : text);
  sameTime.advance(day);
  await assert.rejects(collectEnergy(root, sameTime), /edition conflict/);
  const older = source((_n, text, headers) => {
    headers.set('last-modified', date(base - 2 * day));
    return text;
  });
  older.advance(2 * day);
  await assert.rejects(collectEnergy(root, older), /edition regression/);
  assert.equal(readEdition(join(root, first.edition))[0]!.rows[0]!.brand_name, 'Example');
  assert.deepEqual(readdirSync(root).filter(n => !n.startsWith('.')), [first.edition]);
});
