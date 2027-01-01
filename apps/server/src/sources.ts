import type { FastifyInstance } from 'fastify';
import type { Provider } from '@pc-scout/core';
import {
  defaultRegistry, missingSettings, needsCredentials, providerReadiness,
  retailProfiles, retailStatus, secondarySources,
} from '@pc-scout/providers';
import type { Ledger } from './inventory/ledger.js';

const retailIds = new Set(retailProfiles.map(p => p.id));

export function providerInfo(p: Provider) {
  const d = p.definition;
  return {
    id: d.id, name: d.name, tier: d.tier, cost: d.cost, category: d.category, regions: d.regions,
    kinds: d.kinds, categories: d.categories, listingTypes: d.listingTypes, unsupportedFilters: d.unsupportedFilters,
    requiresKeyword: d.requiresKeyword,
    readiness: providerReadiness(p), hasLiveFetch: Boolean(d.hasLiveFetch),
    enabled: d.enabled, disabledReason: d.disabledReason, freeCredentials: d.credentials?.free !== false,
    needsCredentials: needsCredentials(p), credentialHowTo: d.credentials?.howTo,
  };
}

export function capabilityCounts(providers: Provider[]) {
  const live = providers.filter(p => p.definition.enabled && p.definition.hasLiveFetch);
  return {
    providers: providers.length, liveFetchers: live.length,
    configured: live.filter(p => providerReadiness(p) === 'ready').length,
  };
}

/** Return a small allowlist of public status fields. Never serialize grants, URLs or environment values. */
export function sourceConfiguration(p: Provider) {
  const d = p.definition;
  const retail = retailIds.has(d.id) ? retailStatus(d.id) : undefined;
  const readiness = providerReadiness(p);
  const state = secondarySources.has(d.id) ? 'file_only'
    : retail && retail.access !== 'approved' ? 'needs_grant'
    : readiness;
  const guide = retail ? 'SOURCE_VERIFICATION' : state === 'file_only' ? 'SECONDARY'
    : d.id === 'gsa-auctions' ? 'GSA' : d.category === 'community' ? 'CLASSIFIEDS' : 'PROVIDERS';
  return {
    id: d.id, name: d.name, regions: d.regions, category: d.category,
    state, guide, listingTypes: d.listingTypes,
    settings: d.credentials?.env ?? [], missing: missingSettings(p),
    instructions: d.disabledReason ?? (state === 'fixture_only' ? undefined : d.credentials?.howTo),
    retail: retail && {
      access: retail.access, verification: retail.verification, routes: retail.routes,
      route: retail.route, currency: retail.currency, reviewedAt: retail.lastVerifiedAt,
    },
  };
}

export function sourceReport(mode: 'live' | 'fixtures', report: ReturnType<Ledger['quality']>, providers: Provider[]) {
  const measurements = new Map(report.providers.map(r => [r.provider, r.current]));
  const rows = providers.map(p => {
    const config = sourceConfiguration(p);
    const q = measurements.get(config.id);
    const activity = q ? {
      attempts: q.attempts, requests: q.requests, cacheHits: q.cacheHits, failures: q.failures,
      observed: q.observed, matches: q.networkMatches, partial: q.partial,
    } : null;
    return { ...config, activity };
  });
  return {
    mode, days: report.days, asOfMs: report.asOfMs, ...capabilityCounts(providers),
    withMatches: rows.filter(r => r.activity?.matches).length, rows,
  };
}

export function registerSources(app: FastifyInstance, ledger: Pick<Ledger, 'quality'>, mode: 'live' | 'fixtures') {
  app.get('/api/providers', async () => defaultRegistry.all().map(providerInfo));
  app.get('/api/source-status', async () => sourceReport(mode, ledger.quality(7), defaultRegistry.all()));
}
