import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquire, selection, wakeIn } from '../src/market/acquire.js';
import { dayMs } from '../src/market/daily-state.js';
import { dailyStatus } from '../src/market/daily-state.js';
import { catalogFolder } from '../src/market/catalog/store.js';

const at = Date.parse('2027-01-04T14:00:00Z');
const plan = (mode: string) => selection([mode])!;
function place(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-publications-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'archive');
}

function publication(cached = false) {
  const csv = readFileSync(new URL('../src/market/catalog/2027-01-01.csv', import.meta.url), 'utf8')
    .replaceAll('2027-01-01', '2027-01-03');
  const sha = createHash('sha256').update(csv).digest('hex');
  const path = '/data/live-1p-pc-parts-deals-2026.csv';
  const doc = { '@type': 'Dataset', identifier: 'techfuelhq-live-1p-pc-parts-deals',
    url: 'https://techfuelhq.com/data/pc-parts-deal-finder/', isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/',
    distribution: [{ contentUrl: 'https://techfuelhq.com' + path, encodingFormat: 'text/csv' }] };
  return async (url: string | URL | Request) => {
    if (String(url).endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if (url === doc.url) return new Response('<script type="application/ld+json">' + JSON.stringify(doc) +
      '</script><span><code>' + path + '</code> (54 KB · 210 rows)</span><code class=v3-dataset-cite__sha>' + sha + '</code>');
    assert.equal(url, 'https://techfuelhq.com' + path);
    return new Response(csv, { headers: cached ? { Age: '20' } : {} });
  };
}

test('selection is exact, read-only by default and independent of server switches', async t => {
  const root = place(t);
  assert.deepEqual(selection([]), selection(['--status']));
  for (const args of [['--run'], ['--run='], ['--watch=all'], ['--run=ebay-us'], ['--run=catalog,catalog'],
    ['--run=storage,unknown'], ['--run=catalog', '--status'], ['--run=catalog,'], ['--run=storage', 'x']]) {
    assert.equal(selection(args), undefined);
  }
  assert.deepEqual(selection(['--watch=weekly,storage'])!.sources, ['storage', 'weekly']);
  const status = await acquire(plan('--status=catalog,storage,weekly'), {
    root, request: async () => assert.fail(), now: () => at,
  });
  assert.equal(status.ok, true);
  assert.deepEqual(status.reports.map(r => r.observations), [209, 6483, 68376]);
  assert.ok(!existsSync(root));
  await assert.rejects(acquire(plan('--run=storage'), { root: 'relative' }), /absolute/);
});

test('one daily writer, restart, partial failure and cached reread are measured independently', async t => {
  const root = place(t);
  let attempts = 0;
  const data = publication();
  const request = async (url: string | URL | Request) => {
    attempts++;
    if (String(url).startsWith('https://1tb.us')) throw Error('untrusted body');
    return data(url);
  };
  const run = () => acquire(plan('--run=storage,catalog'), { root, request, now: () => at });
  const both = await Promise.all([run(), run()]);
  assert.equal(attempts, 4);
  assert.deepEqual(both.map(r => r.reports[0]!.status).sort(), ['checked', 'deferred']);
  const report = both.find(r => !r.ok)!;
  assert.equal(report.reports[1]!.status, 'failed');
  assert.doesNotMatch(JSON.stringify(report), /untrusted body/);
  const reopened = await run();
  assert.equal(attempts, 4);
  assert.ok(reopened.reports.every(r => r.status === 'deferred'));
  assert.equal(reopened.reports[0]!.observations, 418);
  assert.equal(reopened.reports[1]!.schedule!.state, 'failed');
  assert.equal(wakeIn(reopened.reports, at), 3_600_000);
  const cached = await acquire(plan('--run=catalog'), { root, request: publication(true), now: () => at + dayMs });
  assert.equal(cached.reports[0]!.status, 'cached');
  assert.equal(cached.reports[0]!.added, 0);
  assert.equal(dailyStatus(catalogFolder(root), at + dayMs).lastVerified, at);
});

test('daily checks respect the UTC opening time and cancelled passes cannot contact another source', async t => {
  const root = place(t);
  const mornings = await acquire(plan('--run=catalog,storage'), {
    root, now: () => at - 2 * 3_600_000, request: async () => assert.fail(),
  });
  assert.ok(mornings.reports.every(r => r.status === 'deferred'));
  assert.ok(!existsSync(root));
  const cancel = new AbortController();
  let called = 0;
  const report = await acquire(plan('--run=catalog,weekly'), { root, now: () => at, signal: cancel.signal,
    request: async () => { called++; cancel.abort(); throw Error('closed'); } });
  assert.equal(called, 1);
  assert.deepEqual(report.reports.map(r => r.status), ['interrupted', 'interrupted']);
  assert.equal(report.ok, false);
  assert.equal(wakeIn(report.reports, at), 60_000);
});

test('weekly failures survive restart and an unreadable archive never appears empty', async t => {
  const root = place(t);
  let attempts = 0;
  const run = () => acquire(plan('--run=weekly'), { root, now: () => at,
    request: async () => { attempts++; return new Response('', { status: 503 }); } });
  assert.equal((await run()).reports[0]!.status, 'failed');
  assert.equal((await run()).reports[0]!.status, 'deferred');
  assert.equal(attempts, 1);
  writeFileSync(join(root, '.market-writer.sqlite'), 'invalid');
  const status = await run();
  assert.equal(status.reports[0]!.status, 'failed');
  assert.equal(status.reports[0]!.observations, undefined);
  assert.equal(attempts, 1);
});

test('offline measurement separates seller identifiers and technical group prices from dated asks', async t => {
  const root = place(t);
  const { reports, ok } = await acquire(selection([])!, { root, now: () => at });
  assert.equal(ok, true);
  assert.deepEqual(reports.map(r => [r.source, r.observations, r.requests]), [
    ['catalog', 209, 0], ['storage', 6483, 0], ['identifiers', 241, 0], ['histories', 2005, 0], ['weekly', 68376, 0],
  ]);
  const { raw, observations, conflicts, discovery, missingMethod, duplicates } = reports[3]!;
  assert.equal(raw, observations + conflicts + discovery + missingMethod + duplicates);
  assert.equal(reports[2]!.distinct, 240);
  assert.equal(reports[2]!.withheld, 7);
  assert.ok(!existsSync(root));
});

test('seller collection waits for today, publisher throttles suppress related traffic after restart', async t => {
  const root = place(t);
  const calls: string[] = [];
  const options = { root, now: () => at, request: async (url: URL | Request | string) => {
    calls.push(String(url));
    return new Response(null, { status: 429, headers: { 'Retry-After': '7200' } });
  } };
  const report = await acquire(plan('--run=histories,identifiers,catalog'), options);
  assert.equal(report.ok, false);
  assert.deepEqual(report.reports.map(row => row.requests), [1, 0, 0]);
  assert.deepEqual(report.reports.map(row => row.responses2xx), [0, 0, 0]);
  assert.equal(report.reports[1]?.reason, 'awaiting_storage_day');
  assert.equal(report.reports[2]?.reason, 'publisher_cooldown');
  const later = await acquire(plan('--run=histories'), options);
  assert.equal(later.reports[0]?.schedule?.retryAfter, at + 7_200_000);
  assert.deepEqual(calls, ['https://techfuelhq.com/robots.txt']);
});

test('a policy block consumes only the selected history reservation and requires no CSV requests', async t => {
  const root = place(t);
  const testRun = () => acquire(plan('--run=histories'), { root, now: () => at,
    request: async () => new Response('User-agent: *\nDisallow: /data/') });
  const pass = await testRun();
  assert.equal(pass.ok, false);
  assert.equal(pass.reports[0]!.requests, 1);
  assert.equal(pass.reports[0]!.responses2xx, 1);
  assert.equal(pass.reports[0]!.observations, 2005);
  assert.equal((await testRun()).reports[0]!.requests, 0);
});
