import { bucketFor } from './rate-limiter.js';
import { breakerFor } from './circuit-breaker.js';
import { globalCache } from './cache.js';
import { robotsAllows, type RobotsPolicy } from './robots.js';

const DEFAULT_UA = 'PCScoutBot/0.1 (+https://github.com/MHughesDev/pc-scout)';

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
  signal?: AbortSignal;
  retries?: number;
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

  const host = new URL(url).host;
  const bucket = bucketFor(host, opts.rps, opts.burst);

  // Authenticated responses depend on credentials and marketplace headers.
  // Never share them across callers, regions or consecutive auction checks.
  const cacheable = (!opts.method || opts.method === 'GET')
    && ![...new URL(url).searchParams.keys()].some((k) => /^(api_?key|access_token|token)$/i.test(k))
    && !Object.keys(opts.headers ?? {}).some((k) => k.toLowerCase() === 'authorization');
  const cacheKey = `${opts.providerId}:${url}`;
  if (cacheable) {
    const cached = globalCache.get<{ status: number; text: string }>(cacheKey);
    if (cached) return { ...cached, headers: new Headers() };
  }

  if (opts.checkRobots) {
    const allowed = await robotsAllows(url, opts.robotsPolicy ?? 'enforce');
    if (!allowed) throw new ProviderHttpError('disallowed by robots.txt', undefined, false);
  }

  const retries = opts.retries ?? 2;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await bucket.acquire(opts.signal);
      opts.signal?.throwIfAborted();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
      const onParentAbort = () => controller.abort();
      opts.signal?.addEventListener('abort', onParentAbort, { once: true });

      let res: Response;
      try {
        res = await fetch(url, {
          method: opts.method ?? 'GET',
          body: opts.body,
          headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json, text/html, */*', ...opts.headers },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
        opts.signal?.removeEventListener('abort', onParentAbort);
      }

      if (res.status === 429 || res.status === 503) {
        bucket.penalize();
        const retryAfter = Number(res.headers.get('retry-after')) || Math.min(2 ** attempt * 500, 8000);
        if (attempt < retries) { await sleepJittered(retryAfter); continue; }
        throw new ProviderHttpError(`rate limited (${res.status})`, res.status, true);
      }
      if (res.status >= 500) {
        if (attempt < retries) { await sleepJittered(2 ** attempt * 400); continue; }
        breaker.recordFailure();
        throw new ProviderHttpError(`server error ${res.status}`, res.status, true);
      }
      if (!res.ok) {
        breaker.recordFailure();
        throw new ProviderHttpError(`http ${res.status}`, res.status, false);
      }

      const text = await res.text();
      breaker.recordSuccess();
      if (cacheable) globalCache.set(cacheKey, { status: res.status, text }, opts.cacheTtlMs);
      return { status: res.status, text, headers: res.headers };
    } catch (err) {
      lastErr = err;
      if (err instanceof ProviderHttpError) throw err;
      if ((err as Error)?.name === 'AbortError') throw err;
      if (attempt < retries) { await sleepJittered(2 ** attempt * 400); continue; }
      breaker.recordFailure();
    }
  }
  throw lastErr instanceof Error ? lastErr : new ProviderHttpError('unknown fetch failure');
}

export async function providerFetchJson<T>(url: string, opts: FetchOptions): Promise<T> {
  const { text } = await providerFetch(url, opts);
  return JSON.parse(text) as T;
}

function sleepJittered(baseMs: number): Promise<void> {
  const jitter = baseMs * (0.5 + Math.random());
  return new Promise((r) => setTimeout(r, jitter));
}
