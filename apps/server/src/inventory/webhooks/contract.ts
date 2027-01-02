import { createHmac, createSecretKey, timingSafeEqual, type KeyObject } from 'node:crypto';
import { retailProfile } from '@pc-scout/providers';
import { productHosts } from '../../../../../packages/providers/src/catalog/retail-access.js';

const fields = ['source', 'supplier', 'host', 'region', 'currency', 'kind', 'rights', 'since', 'until', 'key'] as const;
type Contract = Record<typeof fields[number], string>;
type Scope = Omit<Contract, 'since' | 'key'>;
export type Binding = { scope: Scope; since: number; until: number; key: KeyObject };
export const maxBytes = 1024 * 1024;

function instant(value: string | undefined) {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return ms > 0 && new Date(ms).toISOString() === value ? ms : NaN;
}

/** A route binds one nonpersonal supplier namespace to one approved product scope. */
export function bindings(env: NodeJS.ProcessEnv, now: number) {
  const result = new Map<string, Binding>();
  const keys = new Set<string>();
  const list: unknown = JSON.parse(env.PC_SCOUT_MERCHANT_HOOKS ?? 'null');
  if (!Array.isArray(list) || !list.length || list.length > 256) throw Error('Expected supplier scopes');
  for (const value of list) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).length !== fields.length || !fields.every(k => typeof value[k] === 'string')) {
      throw Error('Invalid supplier contract');
    }
    const { key, since, ...scope } = value as Contract;
    const profile = retailProfile(scope.source);
    const start = instant(since), end = instant(scope.until);
    const path = '/v1/merchant/' + scope.source + '/' + scope.supplier + '/' + scope.kind;
    if (!profile.routes.includes('merchant') || !productHosts(profile).includes(scope.host) ||
        profile.region !== scope.region || profile.currency !== scope.currency ||
        scope.rights !== 'collection-comparison-and-history' || !/^[a-z0-9_]{1,36}$/.test(scope.supplier) ||
        !['part', 'pc'].includes(scope.kind) || !(start <= now && now < end) || result.has(path)) {
      throw Error('Invalid or duplicate supplier scope');
    }
    if (!/^PC_SCOUT_HOOK_KEY_[A-Z0-9_]{1,48}$/.test(key)) throw Error('Invalid key reference');
    const hex = env[key];
    if (!hex || !/^[a-f0-9]{64}$/.test(hex) || keys.has(hex)) throw Error('Missing or reused supplier key');
    keys.add(hex);
    result.set(path, { scope, since: start, until: end, key: createSecretKey(Buffer.from(hex, 'hex')) });
  }
  return result;
}

// The immutable event ID is the PC-24 snapshot key (route + observed instant).
// A retry can be signed at a new time without minting a new history point.
export function authenticate(route: Binding, path: string, headers: NodeJS.Dict<string | string[]>,
  body: Buffer, now: number) {
  const sent = headers['x-pc-sent-at'], observed = headers['x-pc-observed-at'], mac = headers['x-pc-signature'];
  if (typeof sent !== 'string' || typeof observed !== 'string' || typeof mac !== 'string' ||
      !/^v1=[0-9a-f]{64}$/.test(mac) || !Buffer.isBuffer(body) || !body.length || body.length > maxBytes) return;
  const sentMs = instant(sent), observedMs = instant(observed);
  const valid = (at: number) => route.since <= observedMs && observedMs <= sentMs &&
    sentMs < route.until && observedMs <= at && at < route.until && Math.abs(at - sentMs) <= 300_000;
  if (!valid(now)) return;
  const expected = createHmac('sha256', route.key)
    .update(['pc-scout-v1', 'POST', path, sent, observed, ''].join('\n')).update(body).digest();
  if (!timingSafeEqual(expected, Buffer.from(mac.slice(3), 'hex'))) return;
  return { observed, valid };
}
