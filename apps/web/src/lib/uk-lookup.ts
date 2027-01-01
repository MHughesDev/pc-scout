// Deliberately outside the listing pipeline. No exchange rates, logging or persistence.
const origin = 'https://vantaspec.com';
const buyHosts = new Set([
  'vantaspec.com', 'redirect.viglink.com', 'track.webgains.com', 'www.awin1.com',
  'www.game.co.uk', 'www.scan.co.uk', 'www.overclockers.co.uk', 'www.currys.co.uk',
  'www.awd-it.co.uk', 'www.cclonline.com', 'www.box.co.uk', 'www.ebuyer.com',
]);
const maxResults = 5;

export interface UKOffer {
  name: string;
  url: string;
  retailer: string;
  price: number;
  checkedAt: string;
  buyUrl: string;
}

export interface UKResults {
  offers: UKOffer[];
  attribution: string;
  skipped: number;
}

function record(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function label(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0 && x.length <= 500 && !/[\x00-\x1f\x7f]/.test(x);
}

// Only link to known destinations. Never follow redirects here or rewrite affiliate parameters.
function link(value: unknown, product: boolean): string | undefined {
  if (typeof value !== 'string' || value.length > 4096 || /[\s\\\x00-\x1f\x7f]/.test(value)) return;
  const href = /^\/(?!\/)/.test(value) ? origin + value : value;
  if (!href.startsWith('https://')) return;
  try {
    const u = new URL(href);
    if (u.username || u.password || u.port) return;
    if (product) {
      if (u.origin !== origin || !/^\/products\/[\w-]+\/?$/.test(u.pathname)) return;
    } else if (!buyHosts.has(u.hostname)) return;
    return href;
  } catch {
    return;
  }
}

export class UKLookupError extends Error {}

export function parseUKResults(data: unknown, now: number): UKResults {
  if (!record(data) || !Array.isArray(data.products) || data.products.length > maxResults) {
    throw new UKLookupError('Unexpected VantaSpec response. No prices shown.');
  }
  const attribution = record(data.attribution) ? data.attribution.text : data.attribution;
  const offers: UKOffer[] = [];
  for (const product of data.products) {
    if (!record(product) || !label(product.name) || !record(product.cheapest)) continue;
    const { current, inStock, currency, price, retailer, checkedAt } = product.cheapest;
    if (current !== true || inStock !== true || currency !== 'GBP' || !label(retailer)) continue;
    if (typeof price !== 'number' || price <= 0 || !Number.isSafeInteger(Math.round(price * 100))
        || Math.round(price * 100) / 100 !== price) continue;
    if (typeof checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T.+(Z|[+-]\d\d:\d\d)$/.test(checkedAt)) continue;
    const date = new Date(checkedAt.slice(0, 10));
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== checkedAt.slice(0, 10)) continue;
    const age = now - Date.parse(checkedAt);
    if (!Number.isFinite(age) || age < -300_000 || age > 7 * 86_400_000) continue;
    const url = link(product.url, true);
    const buyUrl = link(product.cheapest.buyUrl, false);
    if (!url || !buyUrl || offers.some(o => o.url === url)) continue;
    offers.push({ name: product.name, url, price, retailer, checkedAt, buyUrl });
  }
  return {
    offers, skipped: data.products.length - offers.length,
    attribution: label(attribution) ? attribution : 'UK prices provided by VantaSpec',
  };
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('application/json')) {
    throw new UKLookupError('VantaSpec did not return price data. Please try again later.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 128 * 1024) {
      await reader.cancel();
      throw new UKLookupError('VantaSpec response too large. No prices shown.');
    }
    body += decoder.decode(value, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

// The only cross-dialog state is a next-request time. Never queue or retry a lookup.
export function createUKLookup(request = fetch, now = Date.now) {
  let nextAllowed = 0;
  return async (query: string, consent: boolean, signal: AbortSignal): Promise<UKResults> => {
    const q = query.trim();
    if (consent !== true || q.length < 2 || q.length > 100 || !label(q)) {
      throw new UKLookupError('Enter a part name or number and confirm this lookup.');
    }
    const options = {
      method: 'GET', signal, cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    } satisfies RequestInit;
    signal.throwIfAborted();
    // Check the local mode first. The query never goes to the PC Scout server.
    const local = await request('/api/health', { ...options, mode: 'same-origin' });
    const health: unknown = local.ok && await local.json();
    if (!record(health) || health.ok !== true || health.mode !== 'live') {
      throw new UKLookupError('UK lookup needs PC Scout live mode. Nothing was sent to VantaSpec.');
    }
    signal.throwIfAborted();
    const start = now();
    if (start < nextAllowed) {
      throw new UKLookupError('Please wait ' + Math.ceil((nextAllowed - start) / 1000) + ' seconds before another lookup.');
    }
    nextAllowed = start + 2100;
    const url = new URL('/api/v1/public/products', origin);
    url.searchParams.set('q', q);
    url.searchParams.set('limit', String(maxResults));
    const response = await request(url.href, { ...options, credentials: 'omit', mode: 'cors' });
    if (response.status === 429) {
      const retry = response.headers.get('retry-after') ?? '';
      const t = now();
      const resume = /^\d+$/.test(retry) ? t + Number(retry) * 1000 : Date.parse(retry);
      nextAllowed = Math.max(t + 60_000, Number.isFinite(resume) ? resume : 0);
      throw new UKLookupError('VantaSpec rate limit reached. Wait at least a minute and try again.');
    }
    const data = await readResponse(response);
    signal.throwIfAborted();
    return parseUKResults(data, now());
  };
}
