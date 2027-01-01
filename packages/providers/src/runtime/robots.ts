import { countQuality } from './quality.js';
import { globalCache } from './cache.js';

/** Minimal robots.txt disallow-rule checker, cached per host for a session. */
interface Rules { disallow: string[]; crawlDelayMs?: number }

async function fetchRobots(origin: string): Promise<Rules> {
  const cacheKey = `robots:${origin}`;
  const cached = globalCache.get<Rules>(cacheKey);
  if (cached) {
    countQuality('cacheHits');
    return cached;
  }
  try {
    countQuality('requests');
    const res = await fetch(`${origin}/robots.txt`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { disallow: [] };
    const text = await res.text();
    const rules = parseRobots(text);
    globalCache.set(cacheKey, rules, 6 * 3600_000);
    return rules;
  } catch {
    return { disallow: [] };
  }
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
export async function robotsAllows(url: string, policy: RobotsPolicy = 'enforce'): Promise<boolean> {
  if (policy === 'ignore') return true;
  try {
    const u = new URL(url);
    const rules = await fetchRobots(u.origin);
    return !rules.disallow.some((p) => p && u.pathname.startsWith(p));
  } catch {
    return true;
  }
}
