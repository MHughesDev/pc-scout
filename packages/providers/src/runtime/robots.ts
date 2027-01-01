import { countQuality } from './quality.js';
import { globalCache } from './cache.js';
import { deferRetry, guarded, retryAfterMs, transportFetch } from './request-guard.js';

/** Minimal robots.txt disallow-rule checker, cached per host for a session. */
interface Rules { disallow: string[]; crawlDelayMs?: number }

async function fetchRobots(origin: string, parent?: AbortSignal): Promise<Rules> {
  const cacheKey = `robots:${origin}`;
  const cached = globalCache.get<Rules>(cacheKey);
  if (cached) {
    countQuality('cacheHits');
    return cached;
  }
  const timeout = AbortSignal.timeout(5000);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  const res = await transportFetch(`${origin}/robots.txt`, { signal });
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    if (res.status === 429 || res.status === 503) deferRetry(retryAfterMs(res.headers.get('retry-after')));
    if (guarded() && res.status !== 404 && res.status !== 410) throw new Error('Robots policy unavailable');
    return { disallow: [] };
  }
  const rules = parseRobots(await res.text());
  globalCache.set(cacheKey, rules, 6 * 3600_000);
  return rules;
}

function parseRobots(text: string): Rules {
  const lines = text.split('\n').map((l) => l.trim());
  let relevant = false;
  const disallow: string[] = [];
  let crawlDelayMs: number | undefined;
  for (const line of lines) {
    const [rawKey, ...rest] = line.split(':');
    if (!rawKey) continue;
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (key === 'user-agent') relevant = value === '*' || /pcscout/i.test(value);
    else if (relevant && key === 'disallow' && value) disallow.push(value);
    else if (relevant && key === 'crawl-delay') crawlDelayMs = Number(value) * 1000;
  }
  return { disallow, crawlDelayMs };
}

export type RobotsPolicy = 'enforce' | 'ignore';

/** true = allowed. Only ever enforced for T5-T8 transports per the conduct rules. */
export async function robotsAllows(url: string, policy: RobotsPolicy = 'enforce', signal?: AbortSignal): Promise<boolean> {
  if (policy === 'ignore') return true;
  try {
    const u = new URL(url);
    const rules = await fetchRobots(u.origin, signal);
    return !rules.disallow.some((p) => p && u.pathname.startsWith(p));
  } catch (error) {
    // Never treat a denied request or an inaccessible policy as permission
    // for unattended collection. Preserve existing interactive behavior.
    if (guarded()) throw error;
    return true;
  }
}
