import { Buffer } from 'node:buffer';
import { providerFetchJson } from '../runtime/http.js';

// Browse uses a shared application token, but each region must be explicitly
// covered. One US approval cannot enable the other 15 markets.
const markets = new Set('US GB DE AU CA AT BE CH ES FR HK IE IT NL PL SG'.split(' '));

export function browseExpiry(region: string) {
  const scope = process.env.PC_SCOUT_EBAY_BROWSE_APPROVAL ?? '';
  const match = /^free-production-comparison-and-history:([A-Z]{2}(?:,[A-Z]{2}){0,15}):(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(scope);
  if (!match) return;
  const regions = match[1]!.split(',');
  if (!regions.includes(region) || new Set(regions).size !== regions.length || !regions.every(r => markets.has(r))) return;
  const expiry = Date.parse(match[2]!);
  const id = process.env.EBAY_CLIENT_ID?.trim(), secret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!id || !secret || /(?:^|-)(?:SBX|SANDBOX)(?:-|$)/i.test(id) || /[:\s]/.test(id)) return;
  if (expiry > Date.now() && new Date(expiry).toISOString() === match[2]!.replace('Z','.000Z')) return expiry;
}

export function requireBrowse(region: string) {
  const expiry = browseExpiry(region);
  if (!expiry) throw Object.assign(new Error('Approved eBay Browse access required'), { code: 'needs_credentials' });
  return expiry;
}

interface Grant {
  authorization: string;
  token: string;
  refreshAt: number;
}
let active: Grant | undefined;
let pending: { authorization: string; grant: Promise<Grant> } | undefined;

async function issue(authorization: string, expiry: number): Promise<Grant> {
  // All regions share one grant. Individual cancellations must not
  // invalidate another region's pending token request.
  const issuedAt = Date.now();
  const data = await providerFetchJson<{ access_token?: unknown; expires_in?: unknown }>(
    'https://api.ebay.com/identity/v1/oauth2/token',
    {
      providerId: 'ebay-oauth', method: 'POST', rps: 1, burst: 2, retries: 0,
      signal: AbortSignal.timeout(Math.min(8000, Math.max(0, expiry - issuedAt))), strictOrigin: true,
      headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials', scope: 'https://api.ebay.com/oauth/api_scope',
      }).toString(),
    },
  ).catch(() => { throw new Error('eBay application token unavailable'); });
  const ttl = Number(data.expires_in) * 1000;
  if (typeof data.access_token !== 'string' || !data.access_token.trim() || !Number.isFinite(ttl) || ttl <= 0) {
    throw new Error('Invalid eBay access grant');
  }
  return {
    authorization, token: data.access_token,
    refreshAt: issuedAt + ttl - Math.min(60_000, ttl / 10),
  };
}

export function invalidateEbayGrant(token: string) {
  if (active?.token === token) active = undefined;
}

export async function ebayToken(signal: AbortSignal, region: string): Promise<string> {
  signal.throwIfAborted();
  const expiry = requireBrowse(region);
  const id = process.env.EBAY_CLIENT_ID?.trim();
  const secret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error('needs_credentials');
  const authorization = 'Basic ' + Buffer.from(id + ':' + secret).toString('base64');
  if (active?.authorization === authorization && active.refreshAt > Date.now()) return active.token;
  if (pending?.authorization !== authorization) {
    const grant: Promise<Grant> = issue(authorization, expiry).then((value) => {
      if (pending?.authorization === authorization) active = value;
      return value;
    }).finally(() => {
      if (pending?.grant === grant) pending = undefined;
    });
    pending = { authorization, grant };
  }
  const request = pending.grant;
  return new Promise<string>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    request.then(
      ({ token }) => { signal.removeEventListener('abort', onAbort); resolve(token); },
      (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}
