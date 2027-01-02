import { retailProfiles } from '../../catalog/retail-profiles.js';

export type StoreSource = 'microcenter' | 'bhphoto' | 'adorama';

export function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,79}$/.test(value);
}

export function instant(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const t = Date.parse(value);
  return Number.isFinite(t) && new Date(t).toISOString() === value.replace(/(\d)Z$/, (_, d) =>
    value.includes('.') ? d + 'Z' : d + '.000Z') ? t : NaN;
}

// Operator assertion for an offline preview only. This never enables a route.
export function scope(input: unknown, now: number) {
  const data = input as Record<string, unknown>;
  if (!Number.isSafeInteger(now) || !data || data.rights !== 'licensed-branch-comparison' ||
      data.version !== 1 || data.region !== 'US' || typeof data.source !== 'string' || !['microcenter', 'bhphoto', 'adorama'].includes(data.source) ||
      retailProfiles.find(p => p.id === data.source)?.domain !== data.host || typeof data.host !== 'string' ||
      !(instant(data.until) > now) || !Array.isArray(data.branches) || !data.branches.length ||
      data.branches.length > 500 || !data.branches.every(identifier) ||
      new Set(data.branches).size !== data.branches.length || !Array.isArray(data.rows) || data.rows.length > 5000)
    throw Error('Invalid branch comparison scope');
  const observed = instant(data.observedAt);
  const ttl = data.maxAgeMinutes;
  if (typeof ttl !== 'number' || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > 60 ||
      !(observed <= now && now - observed < ttl * 60_000)) throw Error('Invalid or stale branch stock');
  return { source: data.source as StoreSource, observed, branches: new Set<string>(data.branches), rows: data.rows as unknown[] };
}
