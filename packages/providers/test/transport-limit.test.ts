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
