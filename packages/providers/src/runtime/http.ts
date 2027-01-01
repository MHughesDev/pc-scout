import { boundedText } from './retail-policy.js';
import { countQuality, invalidLayout } from './quality.js';
import { deferRetry, guarded, RequestDenied, retryAfterMs, transportFetch } from './request-guard.js';
export { retryAfterMs } from './request-guard.js';
import { bucketFor } from './rate-limiter.js';
import { breakerFor } from './circuit-breaker.js';
import { globalCache } from './cache.js';
import { DEFAULT_UA, robotsAllows, type RobotsPolicy } from './robots.js';

export class ProviderHttpError extends Error {
  constructor(message: string, public status?: number, public retryable = false) { super(message); }
}

export interface FetchOptions {
  providerId: string;
  rps: number;
  burst?: number;
  headers?: Record<string, string>;
  method?: string;
  body?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  robotsPolicy?: RobotsPolicy;
  /** Set for T5-T8: enforced. Public JSON/API transports pass 'ignore'. */
  checkRobots?: boolean;
  /** Fixed retailer routes only. Reject redirects, bound bodies and never reuse a listing response. */
  strictOrigin?: boolean;
  signal?: AbortSignal;
  retries?: number;
}

// RFC 9111 §5.1 includes Age: 0. An absent header does not establish
// an origin read either, so honor explicit intermediary hit signals too.
// Count a response once irrespective of the number of cache hops.
export function cachedResponse(headers: Headers) {
  return headers.has('age') ||
    /;\s*hit(?:=\?1)?\s*(?=[;,]|$)/i.test(headers.get('cache-status') ?? '') ||
    ['cf-cache-status', 'x-cache', 'x-cache-status', 'x-vercel-cache'].some(name =>
      /(?:^|[,\s_-])(?:hit|stale|updating|refreshhit|revalidated)(?=$|[,\s_-])/i.test(headers.get(name) ?? ''));
}

/**
 * The one function every transport calls. Applies: per-host rate limiting,
 * robots.txt (when asked), retry/backoff on 429/5xx, circuit breaker,
 * response caching. Adapters never call `fetch` directly.
 */
export async function providerFetch(url: string, opts: FetchOptions): Promise<{ status: number; text: string; headers: Headers }> {
  opts.signal?.throwIfAborted();
  const breaker = breakerFor(opts.providerId);
  if (breaker.isOpen()) throw new ProviderHttpError('circuit open', undefined, false);

  const target = new URL(url);
  if (opts.strictOrigin && (target.protocol !== 'https:' || target.port || target.username || target.password)) {
    throw new ProviderHttpError('invalid retail origin');
  }
  const host = target.host;
  const bucket = bucketFor(host, opts.rps, opts.burst);

  // Authenticated responses depend on credentials and marketplace headers.
  // Never share them across callers, regions or consecutive auction checks.
  // A scheduled observation must come from a fresh response.
  const cacheable = !opts.strictOrigin && !guarded() && (!opts.method || opts.method === 'GET')
    && ![...new URL(url).searchParams.keys()].some((k) => /^(api_?key|access_token|token)$/i.test(k))
    && !Object.keys(opts.headers ?? {}).some((k) => /^(authorization|x-api-key)$/i.test(k));
  const cacheKey = `${opts.providerId}:${url}`;
  if (cacheable) {
    const cached = globalCache.get<{ status: number; text: string }>(cacheKey);
    if (cached) {
      countQuality('cacheHits');
      return { ...cached, headers: new Headers() };
    }
  }

  if (opts.checkRobots) {
    const allowed = await robotsAllows(url, opts.robotsPolicy, opts.signal, bucket, opts.strictOrigin);
    if (!allowed) throw new ProviderHttpError('disallowed by robots.txt', undefined, false);
  }

  const retries = opts.retries ?? (opts.strictOrigin || opts.checkRobots ? 0 : 2);
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    opts.signal?.throwIfAborted();
    try {
      await bucket.acquire(opts.signal);
      opts.signal?.throwIfAborted();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
      const onParentAbort = () => controller.abort();
      opts.signal?.addEventListener('abort', onParentAbort, { once: true });

      let res: Response;
      let text = '';
      try {
        res = await transportFetch(url, {
          method: opts.method ?? 'GET',
          body: opts.body,
          // A second target would bypass its access policy and request accounting.
          redirect: 'error',
          headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json, text/html, */*', ...opts.headers },
          signal: controller.signal,
        });
        // Keep cancellation and the HTTP timeout active through the body read.
        if (res.ok) text = opts.strictOrigin || opts.checkRobots ? await boundedText(res, 8 * 1024 * 1024) : await res.text();
        else void res.body?.cancel().catch(() => {});
      } finally {
        clearTimeout(timeout);
        opts.signal?.removeEventListener('abort', onParentAbort);
      }

      if (res.status === 429 || res.status === 503) {
        bucket.penalize();
        const minimum = retryAfterMs(res.headers.get('retry-after'));
        // A delay too large for Node timers must never wrap to an immediate retry.
        if (!deferRetry(minimum) && attempt < retries && (minimum ?? 0) <= 60_000) {
          await waitForRetry(2 ** attempt * 500, opts.signal, minimum);
          continue;
        }
        throw new ProviderHttpError(`rate limited (${res.status})`, res.status, true);
      }
      if (res.status >= 500) {
        if (attempt < retries) { await waitForRetry(2 ** attempt * 400, opts.signal); continue; }
        breaker.recordFailure();
        throw new ProviderHttpError(`server error ${res.status}`, res.status, true);
      }
      if (!res.ok) {
        breaker.recordFailure();
        throw new ProviderHttpError(`http ${res.status}`, res.status, false);
      }

      breaker.recordSuccess();
      if (cachedResponse(res.headers)) countQuality('cacheHits');
      else if (cacheable && !res.headers.has('vary') &&
        !/(?:^|,)\s*(?:no-store|no-cache|private|max-age\s*=\s*0)\b/i.test(res.headers.get('cache-control') ?? '')) {
        globalCache.set(cacheKey, { status: res.status, text }, opts.cacheTtlMs);
      }
      return { status: res.status, text, headers: res.headers };
    } catch (err) {
      lastErr = err;
      opts.signal?.throwIfAborted();
      if (err instanceof ProviderHttpError || err instanceof RequestDenied) throw err;
      if ((err as Error)?.name === 'AbortError') throw err;
      if (attempt < retries) { await waitForRetry(2 ** attempt * 400, opts.signal); continue; }
      breaker.recordFailure();
    }
  }
  throw lastErr instanceof Error ? lastErr : new ProviderHttpError('unknown fetch failure');
}

export async function providerFetchJson<T>(url: string, opts: FetchOptions): Promise<T> {
  const { text } = await providerFetch(url, opts);
  try {
    return JSON.parse(text) as T;
  } catch {
    invalidLayout('Invalid JSON response', 'parse_drift');
  }
}

function waitForRetry(baseMs: number, signal?: AbortSignal, minimum = 0): Promise<void> {
  const ms = Math.max(minimum, Math.ceil(baseMs * (0.5 + Math.random())));
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
