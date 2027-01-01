import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { setImmediate } from 'node:timers/promises';
import { normalizeListing, type Provider, type SearchEvent } from '@pc-scout/core';
import { runSearch } from '@pc-scout/engine';
import { ProviderRegistry } from '@pc-scout/providers';
import { SearchStore } from '../src/search-store.js';

// From the repository root:
// pnpm --filter @pc-scout/server exec node --expose-gc --import tsx bench/events.ts
process.env.PC_SCOUT_MODE = 'fixtures';
const batch = 250;

function source(index: number): Provider {
  const id = 'offline-' + index;
  return {
    definition: {
      id, name: id, tier: 'T1', cost: 'free_open', enabled: true, regions: ['US'],
      kinds: ['part'], nativeFacets: [], category: 'retailer', rateLimit: { rps: 1 },
    },
    supports: () => true,
    async search() {
      await setImmediate();
      const listings = Array.from({ length: batch }, (_, i) => {
        const externalId = String(index * batch + i);
        const item = normalizeListing({
          externalId, title: 'Corsair 32GB DDR5 (2x16GB) desktop memory kit',
          condition: 'new', url: 'https://shop.example/' + externalId,
          price: 80 + (i % 120), freeShipping: true,
        }, { kind: 'part', provider: { id, name: id, tier: 'T1' } });
        assert.ok(item);
        return item;
      });
      return { listings };
    },
  };
}

function memory() {
  assert.ok(global.gc, 'Run with --expose-gc');
  global.gc();
  global.gc();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
}

// A late subscriber: compare the original event-array policy and one
// serialization per replay with the current server path on identical searches.
async function measure(count: number, compact: boolean) {
  const registry = new ProviderRegistry(Array.from({ length: count / batch }, (_, i) => source(i)));
  const baseline: SearchEvent[] = [];
  const store = new SearchStore();
  const session = store.create('offline')!;
  memory();
  let firstMs = 0;
  const start = performance.now();
  const stats = await runSearch({
    searchId: 'offline', registry, maxConcurrent: 4, budgetMs: 60_000,
    query: { mode: 'part', limit: 500, perProviderLimit: batch, groupDuplicates: false, sort: 'price_asc' },
    onEvent(event) {
      if (compact) session.push(event);
      else baseline.push(event);
      if (!firstMs && event.type === 'results.batch' && event.matchedIds?.length) firstMs = performance.now() - start;
    },
  });
  const completeMs = performance.now() - start;
  assert.ok(firstMs);
  assert.equal(stats.totalFetched, count);
  assert.equal(stats.resultCount, 500);
  await setImmediate();
  let replayBytes = 0;
  const sink = new Writable({
    write(chunk, _, callback) { replayBytes += chunk.length; callback(); },
  });
  const replayStart = performance.now();
  if (compact) session.stream(sink);
  else {
    for (const event of baseline) sink.write('data: ' + JSON.stringify(event) + '\n\n');
    sink.end();
  }
  await finished(sink);
  const replayMs = performance.now() - replayStart;
  if (compact) assert.equal(replayBytes, session.bytes);
  // Compare the same completed run with and without its retained replay.
  // Taking a pre-search delta can accidentally include garbage from earlier trials.
  await setImmediate();
  const withReplay = memory();
  baseline.length = 0;
  store.close();
  await setImmediate();
  const retainedBytes = withReplay - memory();
  return { firstMs, completeMs, retainedBytes, replayBytes, replayMs };
}

await measure(500, false);
await measure(500, true);
for (const count of [1_000, 10_000]) {
  const trials = { array: [], compact: [] } as Record<'array' | 'compact', Awaited<ReturnType<typeof measure>>[]>;
  for (let pass = 0; pass < 3; pass++) {
    for (const compact of [pass % 2 === 0, pass % 2 !== 0]) {
      trials[compact ? 'compact' : 'array'].push(await measure(count, compact));
    }
  }
  for (const policy of ['array', 'compact'] as const) {
    const median = (key: keyof typeof trials.array[number]) =>
      Number(trials[policy].map(t => t[key]).sort((a, b) => a - b)[1]!.toFixed(2));
    console.log(JSON.stringify({
      count, policy, samples: 3, firstMs: median('firstMs'), completeMs: median('completeMs'),
      retainedBytes: median('retainedBytes'), replayBytes: median('replayBytes'), replayMs: median('replayMs'),
    }));
  }
}
