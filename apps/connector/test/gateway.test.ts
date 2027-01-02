import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { APIGatewayProxyEventV2WithJWTAuthorizer as Event } from 'aws-lambda';
import type { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { gateway, dynamo, type Store } from '../src/lambda.js';

const now = Date.UTC(2026, 10, 12);
const observation = {
  date: '2026-10-10', priceCents: 7629, basis: 'daily_low', source: 'Test publisher',
  sourceUrl: 'https://example.invalid/ram', attribution: 'Test publisher, daily prices',
};
const edition = {
  partNumber: 'A-1', revision: 'test', permission: 'commercial-mcp', region: 'US',
  currency: 'USD', validUntilMs: now + 1, observations: [observation],
};
const store: Store = {
  paidUntilMs: async id => id === 'paid' ? now + 1 : now,
  history: async () => edition,
};
const event = (subject = 'paid') => ({
  routeKey: 'POST /mcp', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
  requestContext: { http: { method: 'POST' }, authorizer: { jwt: {
    claims: { sub: subject, token_use: 'access' }, scopes: ['pc-scout/read'],
  } } }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
} as unknown as Event);
const http = gateway(store, () => now);
const offer = { id: 'a', kind: 'fixed', unitCents: 8129, quantity: 2, shipping: 400, tax: 531, fees: 0, duty: 0, premium: 0 };

test('real MCP SDK client negotiates, discovers tools, compares and retrieves only exact dated history offline', async t => {
  const client = new Client({ name: 'fixture', version: '1' });
  t.after(() => client.close());
  const transport = new StreamableHTTPClientTransport(new URL('https://fixture.invalid/mcp'), {
    fetch: async (url, init) => {
      const req = new Request(url, init);
      const e = event();
      e.requestContext.http.method = req.method;
      e.headers = Object.fromEntries(req.headers);
      e.body = await req.text();
      const r = await http(e);
      assert.match(r.headers['cache-control'], /no-store/);
      return new Response(r.body || null, { status: r.statusCode, headers: r.headers });
    },
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['compare_offers', 'get_price_history']);
  assert.ok(tools.every(t => t.annotations?.readOnlyHint));
  const compare = (offers: unknown[]) => client.callTool({ name: 'compare_offers', arguments: { offers } });
  const quotes = await compare([offer, { ...offer, id: 'b', unitCents: 8128 },
    { ...offer, id: 'c', shipping: null, unitCents: 50 }, { ...offer, id: 'd', unitCents: 2, kind: 'bid' }]);
  assert.deepEqual((quotes.structuredContent as Record<string, unknown>).rankedFixedIds, ['b', 'a']);
  const rows = (quotes.structuredContent as Record<string, unknown>).rows as { deliveredCents: number | null, exclusions: string[] }[];
  assert.deepEqual(rows.map(r => r.deliveredCents), [17189, 17187, null, null]);
  assert.deepEqual(rows[2]?.exclusions, ['unknown-shipping']);
  const incomplete = await compare([{ ...offer, tax: null }, { ...offer, id: 'e', duty: null }]);
  assert.deepEqual((incomplete.structuredContent as Record<string, unknown>).rankedFixedIds, []);
  for (const invalid of [offer, { ...offer, id: 'f', quantity: 1 }, { ...offer, id: 'g', fees: -1 }]) {
    assert.equal((await compare([offer, invalid])).isError, true);
  }
  const history = await client.callTool({ name: 'get_price_history', arguments: { partNumber: 'A-1' } });
  assert.equal((history.structuredContent as Record<string, unknown>).status, 'historical_only');
  assert.deepEqual((history.structuredContent as Record<string, unknown>).observations, [observation]);
});

test('no spoofed subject, browser origins, stale entitlements, wrong scope or ID tokens', async () => {
  const spoof = event('expired');
  spoof.headers['x-user-id'] = 'paid';
  assert.equal((await http(spoof)).statusCode, 403);
  for (const change of [
    (e: Event) => { e.requestContext.authorizer.jwt.scopes = []; },
    (e: Event) => { e.requestContext.authorizer.jwt.claims.token_use = 'id'; },
    (e: Event) => { Reflect.deleteProperty(e.requestContext, 'authorizer'); },
  ]) {
    const e = event();
    change(e);
    assert.equal((await http(e)).statusCode, 401);
  }
  const e = event();
  e.headers.Origin = 'https://example.invalid';
  assert.equal((await http(e)).statusCode, 403);
  for (const paid of [now, now - 1, undefined, NaN, Infinity]) {
    assert.equal((await gateway({ ...store, paidUntilMs: async () => paid }, () => now)(event())).statusCode, 403);
  }
  assert.equal((await http({ ...event(), routeKey: 'GET /mcp' })).statusCode, 405);
  assert.equal((await http({ ...event(), body: 'x'.repeat(32769) })).statusCode, 400);
  assert.equal((await http({ ...event(), isBase64Encoded: true })).statusCode, 400);
  const failure = await gateway({ ...store, paidUntilMs: async () => { throw Error('secret'); } })(event());
  assert.equal(failure.statusCode, 503);
  assert.doesNotMatch(failure.body, /secret/);
});

test('invalid, mismatched, unapproved, expired or future editions cannot release data', async () => {
  for (const data of [undefined, { ...edition, validUntilMs: now }, { ...edition, region: 'UK' },
    { ...edition, partNumber: 'A-2' }, { ...edition, permission: 'internal' }, { ...edition, token: 'secret' },
    ...[{ date: '2027-01-01' }, { sourceUrl: 'https://example.invalid/?token=secret' }, { attribution: '' }]
      .map(diff => ({ ...edition, observations: [{ ...observation, ...diff }] }))]) {
    const e = event();
    e.body = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'get_price_history', arguments: { partNumber: 'A-1' } } });
    const r = await gateway({ ...store, history: async () => data }, () => now)(e);
    assert.deepEqual(JSON.parse(r.body).result.structuredContent, { partNumber: 'A-1', status: 'unavailable', observations: [] });
    assert.doesNotMatch(r.body, /secret|publisher/);
  }
});

test('Dynamo adapter uses separate consistent key reads and rejects canceled rows', async t => {
  const old = { ...process.env };
  t.after(() => { process.env = old; });
  process.env.ENTITLEMENTS = 'subscriptions';
  process.env.EDITIONS = 'history';
  const input: GetItemCommand['input'][] = [];
  const db = dynamo({ send: async (cmd: GetItemCommand) => {
    input.push(cmd.input);
    return { Item: { state: { S: input.length === 1 ? 'active' : 'canceled' },
      paidUntilMs: { N: '23' }, projection: { S: JSON.stringify(edition) } } };
  } } as unknown as DynamoDBClient);
  assert.equal(await db.paidUntilMs('user'), 23);
  assert.equal(await db.paidUntilMs('user'), undefined);
  assert.deepEqual(await db.history('A-1'), edition);
  assert.deepEqual(input[0], { TableName: 'subscriptions', Key: { subject: { S: 'user' } }, ConsistentRead: true });
  assert.deepEqual(input[2], { TableName: 'history', Key: { partNumber: { S: 'A-1' } }, ConsistentRead: true });
});
