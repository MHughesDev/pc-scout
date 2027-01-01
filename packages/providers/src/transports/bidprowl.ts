import { targetedKeyword, type SearchContext } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';
import { invalidLayout } from '../runtime/quality.js';

export const bidProwlId = 'bidprowl';
export const bidProwlRate = { rps: 1, burst: 1 };
const endpoint = 'https://bidprowl.com/api/v1/mcp';
const version = '2026-07-28';
const method = 'tools/call';
const name = 'search_listings';

export function record(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function json(text: string): unknown {
  try { return JSON.parse(text); }
  catch { invalidLayout('Invalid BidProwl JSON', 'parse_drift'); }
}

// A request-scoped stream may have progress notifications before its one response.
// Ignore comments and notifications. Never interpret instructions or invoke a returned tool.
function readReply(text: string, contentType: string | null): unknown {
  const type = contentType?.split(';')[0]?.trim().toLowerCase();
  if (type === 'application/json') return json(text);
  if (type !== 'text/event-stream') invalidLayout('Invalid BidProwl media type');
  let reply: unknown;
  for (const frame of text.replace(/\r\n?/g, '\n').split('\n\n')) {
    const data = frame.split('\n').filter(s => s.startsWith('data:')).map(s => s.slice(5)).join('\n');
    if (!data) continue;
    const msg = json(data);
    if (record(msg) && msg.jsonrpc === '2.0' && !('id' in msg) &&
        typeof msg.method === 'string' && msg.method.startsWith('notifications/')) continue;
    if (reply !== undefined) invalidLayout('Ambiguous BidProwl response');
    reply = msg;
  }
  return reply;
}

/** Only the published keyless search tool, one bounded page per specific hardware query. */
export async function bidProwlPage(ctx: SearchContext): Promise<unknown[]> {
  const term = ctx.query.q;
  if (!targetedKeyword(term)) throw new Error('BidProwl needs a hardware keyword');
  const limit = Math.min(50, Math.floor(ctx.limit));
  if (limit < 1 || !Number.isSafeInteger(limit)) throw new Error('Invalid BidProwl page size');
  const { text, headers } = await providerFetch(endpoint, {
    providerId: bidProwlId, ...bidProwlRate, method: 'POST', strictOrigin: true, checkRobots: true,
    signal: ctx.signal, retries: 0,
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': version, 'Mcp-Method': method, 'Mcp-Name': name,
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method, params: {
        name, arguments: { query: term.trim(), category: 'electronics', limit, page: 1 },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientInfo': { name: 'PCScout', version: '0.1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    }),
  });
  const msg = readReply(text, headers.get('content-type'));
  if (!record(msg) || msg.jsonrpc !== '2.0' || msg.id !== 1 || 'method' in msg) invalidLayout('Invalid BidProwl envelope');
  if ('error' in msg || (record(msg.result) && msg.result.isError === true)) throw new Error('BidProwl search failed');
  if (!record(msg.result) || !Array.isArray(msg.result.content) || msg.result.content.length !== 1) {
    invalidLayout('Invalid BidProwl result');
  }
  const part: unknown = msg.result.content[0];
  if (!record(part) || part.type !== 'text' || typeof part.text !== 'string') invalidLayout('Invalid BidProwl payload');
  const page = json(part.text);
  if (!record(page) || page.page !== 1 || !Array.isArray(page.listings) || page.listings.length > limit ||
      typeof page.total !== 'number' || !Number.isSafeInteger(page.total) || page.total < page.listings.length) {
    invalidLayout('Invalid BidProwl page');
  }
  if (page.total > page.listings.length) ctx.progress?.({ phase: 'partial', pages: 1 });
  return page.listings;
}
