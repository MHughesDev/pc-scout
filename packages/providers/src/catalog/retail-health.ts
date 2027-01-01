import { normalizeMany, passesQuery, unavailableOffer, type ProviderResult } from '@pc-scout/core';
import { providerReadiness, scoutMode } from './define.js';
import { retailKind, retailProfile, retailProvider, retailSnapshot } from './retail.js';
import { retailAccess, type RetailRoute } from './retail-access.js';
import { startProviderQuality } from '../runtime/quality.js';
import { ProviderHttpError } from '../runtime/http.js';
import { withRequestGuard } from '../runtime/request-guard.js';

// Enter only documented, independently reviewed live checks. Neither a valid
// fixture, an authorization grant nor an automated probe writes this register.
interface ReviewedSource {
  route: RetailRoute;
  host: string;
  region: string;
  currency: string;
  path?: string;
  products?: string;
  children?: string;
  revision: string;
  checkedAt: string;
  expiresAt: string;
}
const revision = 'pc-16.3';
const reviews: Readonly<Record<string, ReviewedSource>> = {};

export function retailStatus(id: string, config = process.env.PC_SCOUT_RETAIL_ROUTES) {
  const profile = retailProfile(id);
  const scope = retailAccess(profile, config);
  const grant = scope.state === 'approved' ? scope.grant : undefined;
  const reviewed = reviews[id];
  const current = !!reviewed && !!grant && reviewed.revision === revision && reviewed.route === grant.route
    && reviewed.host === grant.host && reviewed.region === profile.region && reviewed.currency === profile.currency
    && reviewed.path === grant.path && reviewed.products === grant.products && reviewed.children === grant.children
    && Date.parse(reviewed.checkedAt) <= Date.now() && Date.parse(reviewed.expiresAt) > Date.now();
  return {
    id, revision, region: profile.region, currency: profile.currency, routes: profile.routes,
    access: scope.state, route: grant?.route ?? null, readiness: providerReadiness(retailProvider(id, config)),
    lastVerifiedAt: reviewed?.checkedAt ?? null, verification: current ? 'verified' : 'unverified',
  };
}

type Check = { source: 'file'; input: string; preview?: boolean } | { source: 'probe' };

export async function checkRetail(id: string, check: Check, term = 'DDR5', config = process.env.PC_SCOUT_RETAIL_ROUTES) {
  const status = retailStatus(id, config);
  const provider = retailProvider(id, config);
  const live = check.source === 'probe';
  const source = check.source;
  const info = { ...status, source };
  if (live && (scoutMode() !== 'live' || status.readiness !== 'ready')) {
    return { ...info, outcome: 'blocked', checkedAt: null, requests: 0 };
  }
  const quality = startProviderQuality();
  let attempts = 0;
  const started = Date.now();
  try {
    const result: ProviderResult = await quality.run(async () => {
      if (check.source === 'file') {
        const raw = retailSnapshot(id, check.input, term);
        const listings = raw.flatMap(row => normalizeMany([row], {
          provider: { id, name: provider.definition.name, tier: 'T0', region: status.region }, kind: retailKind(row),
        }));
        return { listings, pages: 0, rawReceived: raw.length, rejected: raw.length - listings.length };
      }
      // One named source and one bounded sample, including policy and detail requests.
      return withRequestGuard(() => { if (++attempts > 6) throw new Error('Probe budget'); }, () => provider.search({
        signal: AbortSignal.timeout(12_000), query: { mode: 'part', q: term, category: 'memory' },
        limit: 10, budgetMs: 12_000, now: Date.now, log: () => {},
      }));
    });
    const q = quality.snapshot(result);
    const rows = result.listings;
    const usable = rows.filter(row => !unavailableOffer(row));
    const active = usable.filter(row => row.availability === 'active');
    const matches = usable.filter(row => passesQuery(row, { mode: 'part', q: term, category: 'memory' }));
    const outcome = !rows.length ? q.sourceRows && q.reasons.query_mismatch === q.sourceRows ? 'no_matches'
      : q.sourceRows ? 'rejected' : 'empty' : !usable.length ? 'unavailable'
      : result.truncated ? 'partial' : 'normalized';
    return {
      ...info, outcome, checkedAt: live ? new Date().toISOString() : null, elapsedMs: Date.now() - started,
      requests: q.requests, pages: result.pages, truncated: !!result.truncated, quality: q,
      normalized: rows.length, matchingMemory: matches.length, usable: usable.length, explicitActive: active.length,
      withShipping: usable.filter(r => r.shipping.cost || r.shipping.free).length,
      withProductId: usable.filter(r => Object.values(r.identifiers ?? {}).some(Boolean)).length,
      // A file preview is explicitly offline. No fetchedAt, full response, inferred
      // condition, converted currency or API fields are presented as live evidence.
      offers: check.source === 'file' && check.preview ? rows.slice(0, 500).map(r => ({
        id: r.id, kind: r.kind, title: r.title, url: r.url, price: r.price, originalPrice: r.originalPrice,
        shipping: r.shipping, itemPlusShipping: r.totalPrice, condition: r.conditionKnown ? r.condition : undefined,
        availability: r.availability, quantity: r.quantity, identifiers: r.identifiers,
      })) : undefined,
      withDiscount: usable.filter(r => r.discountPct !== undefined).length,
    };
  } catch (error) {
    const q = quality.snapshot();
    const outcome = error instanceof ProviderHttpError && [401, 403, 429].includes(error.status ?? 0) ? 'restricted'
      : error instanceof ProviderHttpError && error.message === 'disallowed by robots.txt' ? 'restricted'
      : q.layoutErrors ? 'layout_error' : 'failed';
    return { ...info, outcome, checkedAt: live && q.requests ? new Date().toISOString() : null, requests: q.requests, quality: q };
  }
}
