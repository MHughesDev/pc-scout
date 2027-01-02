import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SearchContext } from '@pc-scout/core';
import { defaultRegistry, communityProviders, classifiedsProviders } from '../src/catalog/index.js';
import { providerReadiness } from '../src/catalog/define.js';
import { postLocation, askingTerms, postEvidence } from '../src/catalog/community-evidence.js';
import { startProviderQuality } from '../src/runtime/quality.js';

const context = (): SearchContext => ({
  query: { mode: 'part', category: 'memory' },
  budgetMs: 15_000, signal: new AbortController().signal, limit: 12, now: Date.now, log: () => {},
});

async function withAccess(fetch: typeof globalThis.fetch, scenario: () => Promise<void>) {
  const previous = { ...process.env };
  const original = globalThis.fetch;
  try {
    globalThis.fetch = fetch;
    process.env.PC_SCOUT_MODE = 'live';
    process.env.REDDIT_OAUTH_TOKEN = 'test-token';
    process.env.REDDIT_USER_AGENT = 'test:pcscout:0.1 (by /u/example)';
    process.env.REDDIT_APPROVED_HARDWARESWAP = 'history-and-deletions-managed:backups-and-caches:2099-12-31:60';
    await scenario();
  } finally {
    globalThis.fetch = original;
    for (const key of ['PC_SCOUT_MODE', 'REDDIT_OAUTH_TOKEN', 'REDDIT_USER_AGENT', 'REDDIT_APPROVED_HARDWARESWAP']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test('no public JSON, unapproved community, missing OAuth or unlicensed city feed requests', async () => {
  let calls = 0;
  await withAccess(async () => { calls++; throw Error('Unexpected network'); }, async () => {
    const source = defaultRegistry.get('r-hardwareswap')!;
    const ctx = context();
    for (const scope of ['history-and-deletions-managed', 'history-and-deletions-managed:backups-and-caches:2020-01-01:60',
      'history-and-deletions-managed:backups-and-caches:2099-12-31:0']) {
      process.env.REDDIT_APPROVED_HARDWARESWAP = scope;
      await assert.rejects(source.search(ctx), {code:'needs_credentials'});
    }
    delete process.env.REDDIT_APPROVED_HARDWARESWAP;
    assert.equal(providerReadiness(source), 'needs_credentials');
    assert.equal(source.supports(ctx.query), false);
    assert.equal((await source.probe!(ctx.signal)).state, 'needs_credentials');
    process.env.REDDIT_APPROVED_HARDWARESWAP = 'false';
    await assert.rejects(source.search(ctx), { code: 'needs_credentials' });
    delete process.env.REDDIT_OAUTH_TOKEN;
    for (const provider of communityProviders) {
      assert.equal(providerReadiness(provider), 'needs_credentials');
      await assert.rejects(provider.search(ctx), { code: 'needs_credentials' });
    }
    const cities = classifiedsProviders.filter(p => p.definition.id.startsWith('craigslist-'));
    assert.ok(cities.some(p => p.definition.name.includes('Joplin')));
    assert.ok(cities.some(p => p.definition.name.includes('Fayetteville')));
    for (const city of cities) {
      assert.equal(providerReadiness(city), 'disabled');
      assert.equal(city.definition.hasLiveFetch, false);
      assert.equal(city.definition.cost, 'restricted');
      assert.equal((await city.probe!(ctx.signal)).state, 'disabled');
      assert.deepEqual((await city.search(ctx)).listings, []);
    }
    assert.equal(calls, 0);
  });
});

test('coarse tags, exact shipping, negation and explicit evidence', () => {
  assert.deepEqual(postLocation('[FS] [USA-MO] RAM'), { country: 'US', region: 'MO' });
  assert.deepEqual(postLocation('[CAN-BC] [H] RAM'), { country: 'CA', region: 'BC' });
  assert.deepEqual(postLocation('[UK] GPU'), { country: 'GB' });
  assert.equal(postLocation('[US-BC]'), undefined);
  assert.equal(postLocation('[CA]'), undefined);
  assert.deepEqual(askingTerms('$100 plus $12 shipping', 'CA')?.shippingCost, { amount: 12, currency: 'CAD' });
  assert.equal(askingTerms('CAD 100 + USD 12 shipping', 'CA'), undefined);
  assert.equal(askingTerms('$100 shipped or $80 local', 'US'), undefined);
  assert.equal(askingTerms('$100 can be shipped', 'US')?.freeShipping, undefined);
  assert.equal(askingTerms('$100 local only, free shipping', 'US'), undefined);
  assert.equal(askingTerms('$100 pickup only', 'US')?.localPickupOnly, true);
  assert.equal(postEvidence('not broken').damageNotes, undefined);
  assert.equal(postEvidence('Broken, no warranty').warrantyTerms, 'no warranty');
});

test('OAuth paging retains coarse Canadian pickup evidence without retaining bodies or following other communities', async () => {
  const row = (id: string, extra = {}) => ({ data: {
    id, permalink: '/r/hardwareswap/comments/' + id + '/example_private_slug/',
    title: '[CAN-ON] [H] Lot of 3 DDR5 sticks [W] local cash',
    selftext: 'Asking $120 pickup only. Untested. No warranty. Confidential example.',
    author: 'hidden_author', link_flair_text: 'Available', ...extra,
  } });
  const calls: URL[] = [];
  await withAccess(async url => {
    calls.push(new URL(String(url)));
    return Response.json({ data: {
      children: calls.length === 1 ? [
        row('a1'), row('a2', { author: '[deleted]' }), row('a3', { subreddit: 'x' }),
        {kind:'t4', ...row('pm')}, row('trade', {selftext:'$150 trades accepted'}),
        row('contact', {title:'[FS] DDR5 u/example $100'}), row('wtb',{link_flair_text:'WTB'}),
        row('a4', { permalink: '/r/other/comments/a4/' }), row('a5', { locked: true }),
      ] : [row('a1'), row('a6', { selftext: '$200 + $15 shipping', link_flair_text: null })],
      after: 't3_a1',
    } });
  }, async () => {
    const quality = startProviderQuality();
    const result = await quality.run(() => defaultRegistry.get('r-hardwareswap')!.search(context()));
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.searchParams.get('q'), 'memory');
    assert.equal(calls[1]?.searchParams.get('after'), 't3_a1');
    assert.equal(result.pages, 2);
    assert.equal(result.truncated, true);
    assert.equal(quality.snapshot(result).duplicates, 1);
    assert.equal(quality.snapshot(result).extractionRejected, 8);
    assert.deepEqual(result.listings.map(l => l.externalId), ['a1', 'a6']);
    const first = result.listings[0]!;
    assert.deepEqual(first.location, { country: 'CA', region: 'ON' });
    assert.equal(first.price.currency, 'CAD');
    assert.equal(first.price.amount, 120);
    assert.equal(first.isLot, true);
    assert.equal(first.condition, 'for_parts');
    assert.equal(first.damageNotes, 'Untested');
    assert.equal(first.availability, 'active');
    assert.equal(first.shipping.localPickupOnly, true);
    assert.equal(first.totalPrice, undefined);
    assert.equal(result.listings[1]?.shipping.cost?.amount, 15);
    assert.doesNotMatch(JSON.stringify(result), /hidden_author|private_slug|Confidential|test-token/);
  });
});

test('a reported exhausted quota prevents the next cursor and subsequent requests', async () => {
  let calls = 0;
  await withAccess(async () => {
    calls++;
    return Response.json({ data: { children: [], after: 't3_a2' } }, {
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '180' },
    });
  }, async () => {
    const provider = defaultRegistry.get('r-hardwareswap')!;
    await assert.rejects(provider.search(context()), { status: 429 });
    await assert.rejects(provider.search(context()), { status: 429 });
    assert.equal(calls, 1);
  });
});
