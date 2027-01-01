import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { normalizeListing, type SearchEvent } from '@pc-scout/core';
import { initialSearch, reduceSearch } from '../../web/src/lib/search-state.js';
import { SearchStore } from '../src/search-store.js';

const start: SearchEvent = {
  type: 'search.started', searchId: 'a', mode: 'fixtures', query: { mode: 'part', limit: 1 },
  providers: [], startedAt: '2026-01-01T00:00:00Z',
};
const complete = {
  type: 'search.completed' as const, inventory: { status: 'failed' },
  stats: {
    durationMs: 5, providersPlanned: 1, providersSucceeded: 1, providersFailed: 0,
    totalFetched: 3, totalKept: 2, duplicatesMerged: 0, byProvider: [],
  },
};
const progress = (done: number): SearchEvent => ({
  type: 'search.progress', done, total: 3, totalFetched: done, totalKept: done,
  duplicatesMerged: 0, elapsedMs: done,
});
const failure: SearchEvent = { type: 'search.error', message: 'Search failed', fatal: true };
function capture(blockFirst = false) {
  const events: SearchEvent[] = [];
  let release!: () => void;
  const output = new Writable({
    highWaterMark: blockFirst ? 1 : 1_000_000,
    write(data, _, callback) {
      events.push(JSON.parse(data.toString().slice('data: '.length)));
      if (blockFirst && events.length === 1) release = callback;
      else callback();
    },
  });
  return { events, output, drain: () => release() };
}

test('late replay agrees with live results, excluding discarded observations and superseded previews', async (t) => {
  const store = new SearchStore();
  t.after(() => store.close());
  const session = store.create('a')!;
  const live = capture(), late = capture();
  session.stream(live.output);
  const offer = (externalId: string) => normalizeListing({
    externalId, title: '32GB DDR5 (2x16GB)', url: 'https://shop.example/' + externalId, price: 100,
  }, { kind: 'part', provider: { id: 'p', name: 'p', tier: 'T1' } })!;
  const a = offer('a'), b = offer('b'), c = offer('c');
  const input = [b, a, a, c];
  session.push(start);
  session.push({ type: 'results.batch', listings: input, providerId: 'p', matchedIds: [a.id, c.id] });
  session.push(progress(1));
  session.push(progress(2));
  session.push({ type: 'results.snapshot', rows: [c] });
  session.push(complete);
  session.push(failure);
  session.stream(late.output);
  await Promise.all([finished(live.output), finished(late.output)]);
  const batch = live.events.find(e => e.type === 'results.batch');
  assert.deepEqual(batch?.listings.map(row => row.id), [a.id]);
  assert.equal(input.length, 4);
  assert.deepEqual(late.events.map(e => e.type), ['search.started', 'search.progress', 'results.snapshot', 'search.completed']);
  assert.deepEqual(late.events.at(-1), complete);
  assert.deepEqual(late.events.reduce(reduceSearch, initialSearch), live.events.reduce(reduceSearch, initialSearch));
  assert.equal(late.events.reduce(reduceSearch, initialSearch).rows[0]?.id, c.id);
});

test('blocked readers catch up on drain without queueing skipped frames or evicting active connections', async (t) => {
  const store = new SearchStore({ maxSessions: 1, maxStreams: 1 });
  t.after(() => store.close());
  const session = store.create('a')!;
  const slow = capture(true);
  session.stream(slow.output);
  session.push(start);
  for (let i = 1; i <= 3; i++) session.push(progress(i));
  session.push({ type: 'results.snapshot', rows: [] });
  session.push(complete);
  assert.equal(slow.events.length, 1);
  assert.equal(slow.output.writableLength, Buffer.byteLength('data: ' + JSON.stringify(start) + '\n\n'));
  assert.equal(session.full, true);
  assert.equal(store.create('b'), undefined);
  slow.drain();
  await finished(slow.output);
  assert.deepEqual(slow.events, [start, progress(3), { type: 'results.snapshot', rows: [] }, complete]);
  assert.equal(session.full, false);
  assert.ok(store.create('b'));
  assert.equal(store.get('a'), undefined);
});

test('browser ownership, active limits, byte eviction and server shutdown', () => {
  const store = new SearchStore({ maxActive: 1, maxReplayBytes: 1 });
  const session = store.create('a', 'first')!;
  assert.equal(store.get('a', 'first'), session);
  assert.equal(store.get('a', 'second'), undefined);
  assert.equal(store.get('a'), undefined);
  assert.equal(store.create('b', 'second'), undefined);
  session.push(failure);
  assert.equal(store.get('a', 'first'), session);
  const next = store.create('b', 'second')!;
  assert.equal(store.get('a', 'first'), undefined);
  const pending = capture();
  next.stream(pending.output);
  store.close();
  assert.ok(pending.output.destroyed);
  assert.equal(store.get('b', 'second'), undefined);
});
