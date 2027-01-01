import { liveLookupOptions, lookupJson } from './lookup-json.js';

const endpoint = 'https://cheapsetup.com/api/mcp';
const version = '2026-07-28';
const limit = 10;
export const categories = {
  memory: 'Memory', ssds: 'SSDs', 'graphics-cards': 'Graphics cards', cpus: 'Processors',
  motherboards: 'Motherboards', 'power-supplies': 'Power supplies', cases: 'Cases', 'cpu-coolers': 'CPU coolers',
  monitors: 'Monitors', desktops: 'Desktops', laptops: 'Laptops', mice: 'Mice', keyboards: 'Keyboards', peripherals: 'Peripherals',
};

export class USLookupError extends Error {}
export interface Quote {
  name: string;
  store: string;
  seller?: string;
  checkedAt: string;
  /** Some retailers allow a link only. A missing price cannot enter comparisons. */
  price?: number;
}
export interface Product extends Quote { id: string; url: string; category: string }
export interface Products { products: Product[]; returned: number; total: number; correction?: string }
export interface Stores { offers: Quote[]; returned: number; model: boolean }

const invalid = () => new USLookupError('CheapSetup did not return a supported response. No prices shown.');
const isRecord = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const label = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0 &&
  x.length <= 500 && !/[\p{Cc}<>]/u.test(x);
const productId = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(x);
const destination = (x: unknown): x is string => typeof x === 'string' &&
  /^https:\/\/cheapsetup\.com\/(?:product|model)\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)?(?:\?utm_source=mcp)?$/i.test(x);

function quote(row: Record<string, unknown>, name: unknown, now: number): Quote | undefined {
  const { store, store_slug: slug, collected_at: time, price, price_hidden: hidden, seller } = row;
  if (!label(name) || !label(store) || !label(slug) || row.available !== true || typeof hidden !== 'boolean' ||
      (row.currency != null && row.currency !== 'USD')) return;
  if (typeof time !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(time)) return;
  const t = Date.parse(time);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) !== time.slice(0, 19) ||
      now - t > 86_400_000 || t > now + 300_000) return;
  const result = { name, store, checkedAt: time, seller: label(seller) ? seller : undefined };
  // Enforce the four publisher-only prices even if an upstream flag changes.
  if (hidden || /\b(?:amazon|ebay|best[ -]?buy|walmart)\b/i.test(store + ' ' + slug)) return result;
  if (typeof price !== 'number' || price <= 0 || !Number.isSafeInteger(Math.round(price * 100)) ||
      Math.round(price * 100) / 100 !== price) return;
  return { ...result, price };
}

function products(value: unknown, now: number, category: string): Products {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > limit ||
      value.returned !== value.items.length || typeof value.total !== 'number' ||
      !Number.isSafeInteger(value.total) || value.total < value.items.length) throw invalid();
  const products: Product[] = [];
  const seen = new Set<string>();
  for (const item of value.items) {
    if (!isRecord(item) || !productId(item.id) || seen.has(item.id) || !destination(item.url) ||
        !label(item.category) || !Object.hasOwn(categories, item.category) || (category && item.category !== category)) continue;
    const offer = quote(item, item.name, now);
    if (!offer) continue;
    seen.add(item.id);
    products.push({ ...offer, id: item.id, url: item.url, category: item.category });
  }
  return { products, returned: value.items.length, total: value.total,
    correction: label(value.corrected_query) ? value.corrected_query : undefined };
}

function stores(value: unknown, now: number, selected: Product): Stores {
  // Model URLs can resolve to another representative ID on the same model page.
  const model = new URL(selected.url).pathname.startsWith('/model/');
  if (!isRecord(value) || !productId(value.id) || (!model && value.id !== selected.id) || value.url !== selected.url ||
      value.category !== selected.category || !Array.isArray(value.offers) || value.offers.length > 200) throw invalid();
  // A model page can contain different kits, colours and variants. Keep individual titles.
  const offers: Quote[] = [];
  for (const row of value.offers) {
    if (!isRecord(row)) continue;
    const offer = quote(row, row.title, now);
    if (offer) offers.push(offer);
  }
  return { offers, returned: value.offers.length, model };
}

/** Direct browser lookups only. Never pass query text to the local server or persist results. */
export function createUSLookup(request = fetch, now = Date.now) {
  let nextAllowed = 0;
  async function call(name: 'search_products' | 'get_product', args: Record<string, unknown>,
    consent: boolean, signal: AbortSignal) {
    if (consent !== true) throw new USLookupError('Confirm the lookup before sending it.');
    signal.throwIfAborted();
    const options = liveLookupOptions(signal);
    const local = await request('/api/health', { ...options, mode: 'same-origin' });
    const health: unknown = local.ok && await local.json();
    if (!isRecord(health) || health.ok !== true || health.mode !== 'live') {
      throw new USLookupError('US lookup needs PC Scout live mode. Nothing was sent to CheapSetup.');
    }
    signal.throwIfAborted();
    const start = now();
    if (start < nextAllowed) throw new USLookupError('Please wait ' + Math.ceil((nextAllowed - start) / 1000) + ' seconds and try again.');
    nextAllowed = start + 1100;
    const method = 'tools/call';
    const response = await request(endpoint, {
      ...options, method: 'POST', credentials: 'omit', mode: 'cors',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version, 'Mcp-Method': method, 'Mcp-Name': name,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {
        name, arguments: args, _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientInfo': { name: 'PCScout', version: '0.1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      } }),
    });
    if (response.status === 429) {
      const retry = response.headers.get('retry-after') ?? '';
      const t = now();
      const resume = /^\d+$/.test(retry) ? t + Number(retry) * 1000 : Date.parse(retry);
      nextAllowed = Math.max(nextAllowed, t + 60_000, Number.isFinite(resume) ? resume : 0);
      await response.body?.cancel();
      throw new USLookupError('CheapSetup rate limit reached. Wait at least a minute before trying again.');
    }
    const message = await lookupJson(response, 512 * 1024, invalid);
    signal.throwIfAborted();
    if (!isRecord(message) || message.id !== 1 || message.jsonrpc !== '2.0' || 'error' in message ||
        !isRecord(message.result) || message.result.isError || message.result.resultType !== 'complete') throw invalid();
    return message.result.structuredContent;
  }
  return {
    async search(query: string, category: string, consent: boolean, signal: AbortSignal) {
      const q = query.trim();
      if (!label(q) || q.length < 2 || q.length > 100 || /[:@=]|www\.|\bbearer\s/i.test(q) ||
          (category && !Object.hasOwn(categories, category))) throw new USLookupError('Enter a part name or model number.');
      const value = await call('search_products', { query: q, category: category || undefined, limit }, consent, signal);
      return products(value, now(), category);
    },
    async details(selected: Product, consent: boolean, signal: AbortSignal) {
      if (!productId(selected.id) || !destination(selected.url)) throw invalid();
      const value = await call('get_product', { id: selected.id }, consent, signal);
      return stores(value, now(), selected);
    },
  };
}
