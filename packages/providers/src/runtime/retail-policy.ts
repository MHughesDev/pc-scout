import { deferRetry, retryAfterMs, transportFetch } from './request-guard.js';
import { globalCache } from './cache.js';
import { countQuality } from './quality.js';
import type { TokenBucket } from './rate-limiter.js';

/** Bound decompressed responses too, including those without Content-Length. */
export async function boundedText(res: Response, limit: number, signal?: AbortSignal) {
  const reader = res.body?.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let text = '';
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const encoded = res.headers.get('content-encoding')?.toLowerCase();
    const length = !encoded || encoded === 'identity' ? res.headers.get('content-length') : null;
    if (res.status === 206 || res.headers.has('content-range') ||
        (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) {
      throw new Error('Invalid provider response extent');
    }
    while (reader) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if ((total += value.byteLength) > limit) throw new Error('Provider response too large');
      text += decoder.decode(value, { stream: true });
    }
    if (length !== null && total !== Number(length)) throw new Error('Incomplete provider response');
    return text + decoder.decode();
  } catch (error) {
    // An uncooperative underlying source may never resolve cancel(). The
    // reader's outstanding read is released synchronously by stream cancellation.
    cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader?.releaseLock();
  }
}

// This path deliberately errs on the side of skipping collection. Respect
// restrictions for both the wildcard and named group, even on an Allow tie.
// A declared crawl delay needs coordination beyond the process-local limiter.
export function retailAllowed(policy: string, target: URL) {
  // A full-line comment can document an HTML example such as a <link>
  // without turning robots.txt into a web page. Still reject any markup
  // on a directive or bare line, and require an actual agent group.
  const markup = policy.split(/\r?\n/).some(row => !row.trimStart().startsWith('#') && /<[!a-z]/i.test(row));
  if (markup || !/^\s*user-agent\s*:/im.test(policy)) return false;
  let relevant = false, rules = false;
  const path = target.pathname + target.search;
  const decoded = decodeURIComponent(path);
  for (const row of policy.split(/\r?\n/)) {
    const line = row.split('#', 1)[0]!.trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon < 1) return false;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (rules) relevant = false;
      relevant ||= value === '*' || /^pcscout(?:bot)?(?:\/.*)?$/i.test(value);
      rules = false;
      continue;
    }
    rules = true;
    if (!relevant || !value) continue;
    if (key === 'crawl-delay' && Number(value) !== 0) return false;
    if (key === 'request-rate' || key === 'visit-time') return false;
    if (key !== 'disallow') continue;
    // Linear literal matching. Don't compile remote wildcard expressions as regex.
    if (value.length > 2048) return false;
    const fixedEnd = value.endsWith('$');
    const pieces = decodeURIComponent(fixedEnd ? value.slice(0, -1) : value).split('*');
    if (pieces.length > 64) return false;
    for (const candidate of [path, decoded, target.pathname, decodeURIComponent(target.pathname)]) {
      if (!candidate.startsWith(pieces[0]!)) continue;
      let offset = pieces[0]!.length;
      const matched = pieces.slice(1).every((piece) => {
        const at = candidate.indexOf(piece, offset);
        offset = at + piece.length;
        return at >= 0;
      });
      if (matched && (!fixedEnd || (pieces.length === 1 ? offset === candidate.length : candidate.endsWith(pieces.at(-1)!)))) return false;
    }
  }
  return true;
}

/** Reuse only the policy text, then check this exact target on every read.
 * A warm policy tells us nothing about the age of a listing response. */
export async function checkAccessPolicy(
  target: URL, bucket: TokenBucket, agent: string, strict: boolean, signal?: AbortSignal,
) {
  const key = 'robots-policy:' + target.origin;
  let policy = globalCache.get<string>(key);
  if (policy === undefined) {
    await bucket.acquire(signal);
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(5000);
    const attempt = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const res = await transportFetch(target.origin + '/robots.txt', {
      redirect: 'error', headers: { 'User-Agent': agent, Accept: 'text/plain' },
      signal: attempt,
    });
    if (res.status !== 200) {
      if (res.status === 429 || res.status === 503) deferRetry(retryAfterMs(res.headers.get('retry-after')));
      void res.body?.cancel().catch(() => {});
      return !strict && (res.status === 404 || res.status === 410);
    }
    policy = await boundedText(res, 512 * 1024, attempt);
    globalCache.set(key, policy, 15 * 60_000);
  } else countQuality('policyCacheHits');
  return retailAllowed(policy, target);
}
