import { Buffer } from 'node:buffer';
import { providerFetchJson } from '../runtime/http.js';

interface Grant {
  authorization: string;
  token: string;
  refreshAt: number;
}
let active: Grant | undefined;
let pending: { authorization: string; grant: Promise<Grant> } | undefined;

async function issue(authorization: string): Promise<Grant> {
  // The five regions share one grant. Individual cancellations must not
  // invalidate another region's pending token request.
  const issuedAt = Date.now();
  const data = await providerFetchJson<{ access_token?: unknown; expires_in?: unknown }>(
    'https://api.ebay.com/identity/v1/oauth2/token',
    {
      providerId: 'ebay-oauth', method: 'POST', rps: 1, burst: 2, retries: 0,
      signal: AbortSignal.timeout(8000),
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

export async function ebayToken(signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const id = process.env.EBAY_CLIENT_ID?.trim();
  const secret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new Error('needs_credentials');
  const authorization = 'Basic ' + Buffer.from(id + ':' + secret).toString('base64');
  if (active?.authorization === authorization && active.refreshAt > Date.now()) return active.token;
  if (pending?.authorization !== authorization) {
    const grant: Promise<Grant> = issue(authorization).then((value) => {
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
