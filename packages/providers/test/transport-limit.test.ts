import test from 'node:test';
import assert from 'node:assert/strict';
import { providerFetch } from '../src/runtime/http.js';
import { boundedText } from '../src/runtime/retail-policy.js';
import { withRequestGuard } from '../src/runtime/request-guard.js';

const opts = { providerId: 'bounded-fixture', rps: 100, retries: 0 };
const url = (id: string) => 'https://bounded-fixture.invalid/' + id;

test('existing policy reader counts bytes across UTF-8 boundaries', async () => {
  const bytes = new TextEncoder().encode('a€');
  const body = () => new Response(new ReadableStream({start(c) {
    c.enqueue(bytes.slice(0, 2)); c.enqueue(bytes.slice(2)); c.close();
  }}));
  assert.equal(await boundedText(body(), 4), 'a€');
  await assert.rejects(boundedText(body(), 3), /too large/);
});

test('generic reads enforce decoded ceiling, honest completion and no implicit retry', async t => {
  let canceled = 0;
  const replies = [
    new Response('a', { headers: { 'Content-Length': '2' } }),
    new Response('a', { headers: { 'Content-Length': '0' } }),
    new Response('a', { status: 206 }),
    new Response(new Uint8Array([0xf0,0x90])),
    new Response(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(8 * 1024 * 1024)); c.enqueue(Uint8Array.of(1)); },
      cancel() { canceled++; },
    }), { headers: { 'Content-Length': '5', 'Content-Encoding': 'gzip' } }),
    new Response('complete'),
  ];
  const mock = t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  for (let i = 0; i < 5; i++) {
    await assert.rejects(providerFetch(url('invalid'), { ...opts, retries: 2 }), /provider body/);
    assert.equal(mock.mock.callCount(), i + 1);
  }
  assert.equal(canceled, 1);
  assert.equal((await providerFetch(url('invalid'), opts)).text, 'complete');
  assert.equal(mock.mock.callCount(), 6);
});

test('exactly 8 MiB survives a split multibyte code point', async t => {
  const max = 8 * 1024 * 1024;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(max - 3).fill(65));
      c.enqueue(Uint8Array.of(0xe2)); c.enqueue(Uint8Array.of(0x82, 0xac)); c.close();
    },
  }), { headers: { 'Content-Length': String(max) } }));
  const r = await providerFetch(url('exact'), opts);
  assert.equal(Buffer.byteLength(r.text), max);
  assert.equal(r.text.at(-1), '€');
});

test('stalled body cancels even if underlying cancellation never resolves', async t => {
  let canceled = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    cancel() { canceled++; return new Promise<void>(() => {}); },
  })));
  await assert.rejects(providerFetch(url('stall'), { ...opts, retries: 2, timeoutMs: 20 }), { name: 'AbortError' });
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(canceled, 1);
});

test('throttled response retains publisher pause and cancels body before retry', async t => {
  let delay = 0, canceled = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    cancel() { canceled++; },
  }), { status: 503, headers: { 'retry-after': '3600' } }));
  await assert.rejects(withRequestGuard(() => {}, () =>
    providerFetch(url('throttle'), { ...opts, retries: 2, timeoutMs: 100 }), ms => { delay = ms; }));
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(canceled, 1);
  assert.equal(delay, 3600000);
});
