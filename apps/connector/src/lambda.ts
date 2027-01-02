import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { APIGatewayProxyEventV2WithJWTAuthorizer as Event } from 'aws-lambda';
import { createScout, type Lookup } from './tools.js';

// API Gateway validates issuer, audience, expiry and required scope. Only its
// authorizer context identifies the subscriber. Never trust caller-supplied IDs.
export interface Store {
  paidUntilMs(subject: string): Promise<number | undefined>;
  history: Lookup;
}

export function dynamo(client: Pick<DynamoDBClient, 'send'>): Store {
  async function read(table: string | undefined, key: string, id: string) {
    if (!table) throw new Error('Missing table');
    const response = await client.send(new GetItemCommand({
      TableName: table, Key: { [key]: { S: id } }, ConsistentRead: true,
    }));
    return response.Item;
  }
  return {
    async paidUntilMs(subject) {
      const row = await read(process.env.ENTITLEMENTS, 'subject', subject);
      if (row?.state?.S === 'active') return Number(row.paidUntilMs?.N);
    },
    async history(partNumber) {
      const row = await read(process.env.EDITIONS, 'partNumber', partNumber);
      return row?.projection?.S ? JSON.parse(row.projection.S) : undefined;
    },
  };
}

function reply(statusCode: number, body = '', type = 'application/json') {
  return { statusCode, body, headers: { 'content-type': type, 'cache-control': 'private, no-store' } };
}

export function gateway(store: Store, clock = Date.now) {
  return async (event: Event) => {
    if (event.routeKey !== 'POST /mcp' || event.requestContext?.http?.method !== 'POST') return reply(405);
    // This first route is server-to-server only. Do not silently add browser CORS.
    if (Object.keys(event.headers).some(k => k.toLowerCase() === 'origin')) return reply(403);
    const auth = event.requestContext.authorizer?.jwt;
    const subject = auth?.claims.sub;
    if (typeof subject !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(subject) ||
        auth.claims.token_use !== 'access' || !auth.scopes?.includes('pc-scout/read')) return reply(401);
    if (event.isBase64Encoded || !event.body || Buffer.byteLength(event.body) > 32768) return reply(400);
    try {
      const until = await store.paidUntilMs(subject);
      if (!until || !Number.isSafeInteger(until) || until <= clock()) return reply(403, '{"error":"active_subscription_required"}');
      const server = createScout(store.history, clock);
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        const headers = new Headers();
        for (const key of ['accept', 'content-type', 'mcp-protocol-version']) {
          const value = event.headers[key];
          if (value) headers.set(key, value);
        }
        const res = await transport.handleRequest(new Request('https://connector.invalid/mcp', {
          method: 'POST', headers, body: event.body,
        }));
        return reply(res.status, await res.text(), res.headers.get('content-type') ?? undefined);
      } finally {
        await server.close();
      }
    } catch {
      return reply(503, '{"error":"temporarily_unavailable"}');
    }
  };
}

// A single read-only store can be reused. No user, token, MCP session or price cache is shared.
export const handler = gateway(dynamo(new DynamoDBClient({ maxAttempts: 2 })));
