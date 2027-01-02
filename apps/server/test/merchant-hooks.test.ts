import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';
import { merchantReceiver } from '../src/inventory/webhooks/receiver.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { retailProfiles } from '@pc-scout/providers';
import { authenticate, bindings } from '../src/inventory/webhooks/contract.js';

const now = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (offset = 0) => new Date(now + offset).toISOString();
const path = '/v1/merchant/memoryc-us/warehouse/part';
const key = 'ab'.repeat(32);
const scope = {
  source: 'memoryc-us', supplier: 'warehouse', host: 'www.memoryc.com', region: 'US', currency: 'USD', kind: 'part',
  rights: 'collection-comparison-and-history', since: iso(-86_400_000), until: iso(86_400_000), key: 'PC_SCOUT_HOOK_KEY_A',
};
const env = (entries: unknown[] = [scope]) => ({
  PC_SCOUT_MERCHANT_HOOKS: JSON.stringify(entries), PC_SCOUT_HOOK_KEY_A: key,
});
const feed = Buffer.from('id,title,link,price,availability\n001,32GB DDR5 memory,https://www.memoryc.com/products/kit,110 USD,in_stock\n');
function signed(body = feed, observed = iso(-1000), sent = iso(), route = path, secret = key) {
  const signature = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update('pc-scout-v1\nPOST\n' + route + '\n' + sent + '\n' + observed + '\n').update(body).digest('hex');
  return { 'content-type': 'application/octet-stream', 'x-pc-observed-at': observed,
    'x-pc-sent-at': sent, 'x-pc-signature': 'v1=' + signature };
}

test('every merchant profile can be scoped, API-only profiles, reused keys and invalid scopes are refused', () => {
  let eligible = 0;
  for (const p of retailProfiles) {
    const config = env([{ ...scope, source: p.id, host: p.domain, currency: p.currency, region: p.region }]);
    if (p.routes.includes('merchant')) {
      assert.equal(bindings(config, now).size, 1);
      eligible++;
    } else assert.throws(() => bindings(config, now));
  }
  assert.equal(eligible, 57);
  for (const patch of [{ until: iso() }, { since: iso(1) }, { since: '2026-02-30T00:00:00.000Z' },
    { host: 'elsewhere.invalid' }, { region: 'GB' }, { currency: 'GBP' }, { kind: 'unknown' },
    { supplier: 'third/party' }, { rights: '' }, { extra: 42 }, { key: 'PATH' }]) {
    assert.throws(() => bindings(env([{ ...scope, ...patch }]), now));
  }
  assert.throws(() => bindings(env([scope, { ...scope, kind: 'pc' }]), now));
  assert.throws(() => bindings(env([scope, scope]), now));
  assert.throws(() => bindings({ ...env(), PC_SCOUT_HOOK_KEY_A: 'short' }, now));
});

test('signature binds bytes, route and both clocks, with a bounded delivery window', () => {
  const binding = bindings(env(), now).get(path)!;
  assert.equal(authenticate(binding, path, signed(), feed, now)?.observed, iso(-1000));
  assert.equal(authenticate(binding, path, signed(), feed, now + 300_001), undefined);
  assert.equal(authenticate(binding, path, signed(), Buffer.concat([feed, Buffer.from(' ')]), now), undefined);
  for (const h of [signed(feed, iso(1)), signed(feed, iso(-86_400_001)), signed(feed, iso(), iso(300_001)),
    signed(feed, iso(), iso(), '/other'), signed(feed, iso(), iso(), path, 'cd'.repeat(32)),
    { ...signed(), 'x-pc-sent-at': iso(1) }, { ...signed(), 'x-pc-observed-at': iso(-500) },
    { ...signed(), 'x-pc-signature': 'v1=xyz' }, {}]) {
    assert.equal(authenticate(binding, path, h, feed, now), undefined);
  }
});

function setup(t: TestContext, clock = () => now) {
  const dir = mkdtempSync(join(tmpdir(), 'scout-delivery-'));
  const database = join(dir, 'inventory.sqlite');
  const config = { ...env(), PC_SCOUT_DB: database };
  const app = merchantReceiver(config, clock);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  return { app, database, config };
}

test('only a signed, scoped and complete snapshot can open storage', async t => {
  const { app, database } = setup(t);
  const post = (payload: Buffer, headers = signed(payload), url = path) =>
    app.inject({ method: 'POST', url, headers, payload });
  const calls = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected network'); });
  assert.throws(() => merchantReceiver(env(), () => now));
  assert.equal((await post(feed, signed(), path + '?scope=other')).statusCode, 401);
  assert.equal((await post(feed, signed(), path + '/other')).statusCode, 404);
  assert.equal((await post(feed, signed(feed, iso(-500_000), iso(-400_000)))).statusCode, 401);
  assert.equal((await post(Buffer.from('changed'), signed())).statusCode, 401);
  assert.equal((await post(feed, { ...signed(), 'content-type': 'text/plain' })).statusCode, 415);
  assert.equal((await app.inject({ method: 'POST', url: path, headers: { ...signed(), host: 'other.invalid' },
    payload: feed })).statusCode, 403);
  assert.equal((await post(Buffer.alloc(1024 * 1024 + 1))).statusCode, 413);
  for (const bad of [feed.toString().replace('www.memoryc.com', 'www.example.com'),
    feed.toString().replace('110 USD', '110 EUR'), Buffer.from([0xff]), feed.toString() + 'malformed\n']) {
    const response = await post(Buffer.from(bad));
    assert.equal(response.statusCode, 422);
    assert.deepEqual(response.json(), { error: 'delivery_rejected' });
  }
  assert.equal(existsSync(database), false);
  assert.equal(calls.mock.callCount(), 0);
});

test('an interrupted response, retry with a new timestamp, late history and conflicting retry survive restart', async t => {
  const { app, config, database } = setup(t);
  const first = await app.inject({ method: 'POST', url: path, headers: signed(), payload: feed });
  assert.equal(first.statusCode, 201);
  assert.deepEqual(first.json(), { status: 'stored', accepted: 1, observed: 1 });
  await app.close();
  const reopened = merchantReceiver(config, () => now + 60_000);
  t.after(() => reopened.close());
  const post = (payload: Buffer, date: string) => reopened.inject({
    method: 'POST', url: path, headers: signed(payload, date, iso(60_000)), payload,
  });
  const replay = await post(feed, iso(-1000));
  assert.equal(replay.statusCode, 200);
  assert.deepEqual(replay.json(), { status: 'replay', accepted: 1, observed: 0 });
  const other = Buffer.from(feed.toString().replace('110 USD', '80 USD'));
  assert.equal((await post(other, iso(-1000))).statusCode, 409);
  assert.equal((await post(other, iso(-90_000))).statusCode, 201);
  const ledger = new Ledger(database, new Set());
  try {
    const current = ledger.inventory({}, now).items[0]!;
    assert.equal(ledger.summary().offers, 1);
    assert.equal(ledger.summary().observations, 2);
    assert.equal(current.lifecycle?.state, 'unknown');
    assert.equal(current.data.price.amount, 110);
    assert.deepEqual(ledger.history(current.offerId).items.map(i => i.data.price.amount), [110, 80]);
    assert.deepEqual(ledger.quality(7, now).providers, []);
  } finally { ledger.close(); }
});

test('permission expiration during the write rolls back and a busy writer returns retryable failure', async t => {
  let reads = 0;
  const { app, database, config } = setup(t, () => ++reads <= 2 ? now : now + 86_400_000);
  const req = { method: 'POST' as const, url: path, headers: signed(), payload: feed };
  assert.equal((await app.inject(req)).statusCode, 401);
  const reader = new DatabaseSync(database);
  const next = merchantReceiver(config, () => now);
  t.after(() => next.close());
  try {
    assert.equal(reader.prepare('SELECT count(*) AS n FROM runs').get()?.n, 0);
    reader.exec('BEGIN IMMEDIATE');
    const busy = await next.inject(req);
    assert.equal(busy.statusCode, 503);
    assert.equal(busy.headers['retry-after'], '30');
    assert.doesNotMatch(busy.payload, /sqlite|locked|warehouse|memoryc/i);
    reader.exec('ROLLBACK');
    assert.equal((await next.inject(req)).statusCode, 201);
    assert.equal(reader.prepare('SELECT count(*) AS n FROM observations').get()?.n, 1);
  } finally { reader.close(); }
});

test('real loopback POST of a multi-item TSV is atomic across variants and signing key rotation', async t => {
  const { app, database, config } = setup(t);
  const header = 'id\ttitle\tlink\tprice\tmpn\n';
  const item = (id: number) => id + '\t32GB DDR5 memory\thttps://www.memoryc.com/products/kit-' + id +
    '\t110 USD\tKIT-' + id + '\n';
  const table = Buffer.from(header + item(1) + item(2));
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const response = await fetch(address + path, { method: 'POST', headers: signed(table), body: table });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { status: 'stored', accepted: 2, observed: 2 });
  await app.close();

  const nextKey = 'bc'.repeat(32);
  const next = merchantReceiver({ ...config, PC_SCOUT_HOOK_KEY_A: nextKey }, () => now);
  t.after(() => next.close());
  assert.equal((await next.inject({ method: 'POST', url: path, headers: signed(table), payload: table })).statusCode, 401);
  const changed = Buffer.from(header + item(3) + item(2).replace('KIT-2', 'KIT-4'));
  const result = await next.inject({ method: 'POST', url: path,
    headers: signed(changed, iso(), iso(), path, nextKey), payload: changed });
  assert.equal(result.statusCode, 409);
  const ledger = new Ledger(database, new Set());
  try {
    assert.equal(ledger.summary().offers, 2);
    assert.equal(ledger.summary().observations, 2);
  } finally { ledger.close(); }
});
