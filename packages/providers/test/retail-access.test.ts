import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retailAccess, type RetailProfile } from '../src/catalog/retail-access.js';
import { providerFetch } from '../src/runtime/http.js';
import { retailAllowed } from '../src/runtime/retail-policy.js';

const profile: RetailProfile = {
  id: 'unit', name: 'Test', domain: 'www.merchant.example.org', region: 'US', currency: 'USD',
  group: 'retailer', routes: ['merchant', 'sitemap'],
};
const grant = {
  permission: 'collection-comparison-and-history', route: 'merchant', region: 'US', currency: 'USD',
  path: '/feeds/parts.tsv', until: '2030-10-01T00:00:00Z',
};
const check = (overrides: Record<string, unknown>) =>
  retailAccess(profile, JSON.stringify({ unit: { ...grant, ...overrides } }), Date.UTC(2030, 0, 1)).state;

test('operator scope pins route, HTTPS host, currency, region and authorization window', () => {
  assert.equal(retailAccess(profile, '{}').state, 'unconfigured');
  assert.equal(retailAccess(profile, '{').state, 'invalid');
  assert.equal(check({}), 'approved');
  assert.equal(check({ until: '2029-12-31T23:59:59Z' }), 'expired');
  for (const change of [
    { until: '2030-02-31T00:00:00Z' }, { route: 'api' }, { permission: false },
    { currency: 'CAD' }, { region: 'AU' }, { host: 'merchant.example.org.invalid' },
    { path: '//bad' }, { path: '/feeds/../private' }, { path: '/feed?key=x' },
    { path: '/feed%2fpart' }, { token: 'x' }, { route: 'sitemap', products: '/.*' },
  ]) assert.equal(check(change), 'invalid');
  assert.equal(check({ route: 'sitemap', products: '/p/', children: '/products_' }), 'approved');
});

test('strict retailer HTTP blocks absent policies and encoded, wildcard or grouped disallows', async (t) => {
  const target = new URL('https://merchant.example.org/catalog/list?q=SSD');
  for (const rules of ['Disallow: /catalog/', 'Disallow: /catalog/*?q=*', 'Disallow: /*list$',
    'Disallow: /%63atalog', 'Crawl-delay: 3', 'User-agent: Other\nDisallow: /catalog']) {
    assert.equal(retailAllowed('User-agent: *\n' + rules, target), false);
  }
  assert.equal(retailAllowed('User-agent: *\nDisallow: /account', target), true);
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push(url);
    assert.equal(init.redirect, 'error');
    return new Response('private', { status: 403 });
  });
  await assert.rejects(providerFetch(target.href, { providerId: 'policy', rps: 10, strictOrigin: true, checkRobots: true }));
  assert.deepEqual(requests, [target.origin + '/robots.txt']);
});

test('strict API calls never cache a response across API keys or follow a redirect', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    return new Response(String(++calls));
  });
  for (const key of ['one', 'two']) {
    await providerFetch('https://api.merchant.example.org/feed', {
      strictOrigin: true, providerId: 'api', rps: 10, headers: { 'X-API-Key': key },
    });
  }
  assert.equal(calls, 2);
});

test('HTML examples only in full-line robots comments do not hide access directives', () => {
  const target = new URL('https://merchant.example.org/public-api/v1/products?q=ssd');
  const context = ' # HTML products have <link rel="alternate"> tags\nUser-agent: *\n';
  assert.equal(retailAllowed(context + 'Disallow: /private', target), true);
  for (const directive of ['Disallow: /public-api/', 'Disallow: /*?q=*', 'Crawl-delay: 10',
    'User-agent: PCScout\nDisallow: /', '<html>', 'Allow: / <body>', 'unknown']) {
    assert.equal(retailAllowed(context + directive, target), false);
  }
  assert.equal(retailAllowed('# User-agent: *\n# example <link>', target), false);
});
