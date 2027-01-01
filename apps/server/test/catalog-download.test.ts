import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CatalogDownloadError, downloadCatalog } from '../src/market/catalog/download.js';

const host = 'https://techfuelhq.com';
const page = host + '/data/pc-parts-deal-finder/';
const file = '/data/live-1p-pc-parts-deals-2026.csv';
const policy = 'User-agent: *\nAllow: /';
const content = 'capture_date_utc,name\r\n2027-01-01,Memory\r\n2027-01-01,SSD\r\n';
const sha256 = createHash('sha256').update(content).digest('hex');
const meta = {
  '@type': 'Dataset', identifier: 'techfuelhq-live-1p-pc-parts-deals', url: page,
  isAccessibleForFree: true, license: 'https://creativecommons.org/licenses/by/4.0/',
  distribution: [{ contentUrl: host + file, encodingFormat: 'text/csv' }],
};
const dataset = '<script type=application/ld+json>' + JSON.stringify(meta) + '</script>';
const citation = '<span class=v3-dataset-cite__file><code>' + file + '</code> (0.1 KB · 2 rows)</span> ' +
  '<code class=v3-dataset-cite__sha>' + sha256 + '</code>';
const html = dataset + citation + '<a href="https://merchant.invalid/">Buy</a>';

function mock(...replies: (string | Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const request = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (!reply) throw new Error('Unexpected extra request');
    return typeof reply === 'string' ? new Response(reply) : reply;
  };
  return { calls, run: () => downloadCatalog(request as typeof fetch) };
}

test('refresh reads only three fixed URLs, checks policy each time and preserves exact CSV bytes', async () => {
  const f = mock(policy, html, content, 'User-agent: *\nDisallow: /');
  const result = await f.run();
  assert.deepEqual(result, { bytes: new TextEncoder().encode(content), count: 2, sha256 });
  assert.deepEqual(f.calls.map(c => c.url), [host + '/robots.txt', page, host + file]);
  for (const { init } of f.calls) {
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    assert.match(new Headers(init.headers).get('User-Agent')!, /^PCScout\//);
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.signal, f.calls[0]!.init.signal);
  }
  await assert.rejects(f.run(), /Robots/);
  assert.equal(f.calls.length, 4);
});

test('policy is mandatory and must allow the publisher page and exact file before either is read', async () => {
  for (const blocked of [
    'User-agent: *\nDisallow: /data/pc-parts-deal-finder/',
    policy + '\nUser-agent: PCScout\nDisallow: /data/*.csv$',
    policy + '\nCrawl-delay: 120', policy + '\nDisallow: /%zz', '<html>stub</html>',
    new Response(null, { status: 404 }), new Response(null, { status: 429 }),
    new Response(new Uint8Array(512 * 1024 + 1)),
  ]) {
    const f = mock(blocked);
    await assert.rejects(f.run(), /Robots/);
    assert.equal(f.calls.length, 1);
  }
});

test('require a unique freely licensed dataset, its exact CSV distribution and associated publication facts', async () => {
  for (const changed of [
    html.replace('by/4.0', 'by-nc/4.0') + '<footer>CC BY 4.0</footer>',
    html.replace('Dataset', 'Article'), html.replace('true', 'false'), dataset + html,
    html.replace(host + file, host + '/unrelated.csv'), html.replace('text/csv', 'application/zip'),
    html.replace('2 rows', '0 rows'), html.replace('2 rows', '2001 rows'), html.replace(sha256, 'missing'),
    html + citation, html.replace('<code>' + file, '<code>/other.csv'),
    new Response(null, { status: 302, headers: { location: 'https://merchant.invalid' } }),
    new Response(new Uint8Array(2 * 1024 * 1024 + 1)),
  ]) {
    const f = mock(policy, changed);
    await assert.rejects(f.run(), /Publisher/);
    assert.equal(f.calls.length, 2);
  }
});

test('reject modified bytes, oversized bodies and transport errors without echoing private text', async () => {
  for (const changed of [
    content.replaceAll('\r', ''), new Response(new Uint8Array(1024 * 1024 + 1)),
    new Response('private text', { status: 503 }), new Error('private network details'),
  ]) {
    const f = mock(policy, html, changed);
    await assert.rejects(f.run(), error => {
      assert.ok(error instanceof CatalogDownloadError);
      assert.match(error.message, /^CSV /);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
    assert.equal(f.calls.length, 3);
  }
});
