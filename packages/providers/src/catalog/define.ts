import { withAdapter } from '../runtime/request-guard.js';
import { ProviderHttpError } from '../runtime/http.js';
import type {
  Provider, ProviderDefinition, SearchContext, SearchQuery, ProviderResult, RawListing, ProviderProbe,
} from '@pc-scout/core';
import { countQuality, invalidLayout, rejectNormalization } from '../runtime/quality.js';
import { knownCurrency, normalizeMany, offerCandidate, supportsListingFilters } from '@pc-scout/core';
import { generateFixtureListings, simulateNetwork } from '../fixtures/generator.js';

export type FixtureBehavior = 'normal' | 'slow' | 'flaky' | 'empty' | 'error' | 'needs_credentials';

export interface DefineProviderOptions {
  definition: Omit<ProviderDefinition, 'enabled' | 'hasLiveFetch'> & { enabled?: boolean };
  /** How to decide this provider can serve a query; default: kind + category match. */
  supports?: (query: SearchQuery) => boolean;
  /** Executed only in explicit live mode. Omitting this makes a source demo-only. */
  fetch?: (ctx: SearchContext) => Promise<RawListing[]>;
  /** Demo-mode behavior knob, ignored when `fetch` is used live. */
  fixtureBehavior?: FixtureBehavior;
  fixtureCount?: number;
  /** For providers that cannot accept a blank doctor query. */
  probeQuery?: SearchQuery;
  conditionMap?: Record<string, import('@pc-scout/core').Condition>;
}

export type ProviderReadiness = 'disabled' | 'fixture_only' | 'needs_credentials' | 'ready';

/** Only an explicit opt-in may initiate requests to a marketplace. */
export function scoutMode(): 'fixtures' | 'live' {
  return process.env.PC_SCOUT_MODE === 'live' ? 'live' : 'fixtures';
}

/** Return only documented setting names. A present setting can still fail a semantic check. */
export function missingSettings({ definition }: Pick<Provider, 'definition'>) {
  return definition.credentials?.env.filter(key => !process.env[key]?.trim()) ?? [];
}

export function needsCredentials(provider: Pick<Provider, 'definition'>): boolean {
  if (missingSettings(provider).length) return true;
  const validate = provider.definition.credentials?.configured;
  return !!validate && !validate();
}

/** Live capability, independent of the active demo/live search mode. */
export function providerReadiness({ definition }: Pick<Provider, 'definition'>): ProviderReadiness {
  if (!definition.enabled) return 'disabled';
  if (!definition.hasLiveFetch) return 'fixture_only';
  if (needsCredentials({ definition })) return 'needs_credentials';
  return 'ready';
}

function usableLiveRow(row: RawListing): boolean {
  if (typeof row?.externalId !== 'string' || !row.externalId.trim() || /^(?:undefined|null|nan)$/i.test(row.externalId.trim())) {
    rejectNormalization('missing_id');
    return false;
  }
  try {
    const link = new URL(row.url);
    if (['http:', 'https:'].includes(link.protocol) && !link.username && !link.password
      && !/(^|\.)(?:invalid|example|localhost|test)\.?$/i.test(link.hostname)) return true;
  } catch { /* Count unusable links together. */ }
  rejectNormalization('invalid_link');
  return false;
}

function rejectedLiveRow(row: RawListing, malformed: boolean) {
  if (malformed) return rejectNormalization('normalization_failed');
  if (!row.title?.trim()) return rejectNormalization('parse_drift');
  const amount = row.auction?.currentBid ?? row.price ?? row.auction?.buyItNow;
  const code = (typeof amount === 'object' && amount ? amount.currency : undefined) ?? row.currency;
  const invalid = code !== undefined && (typeof code !== 'string' || !knownCurrency(code));
  rejectNormalization(invalid ? 'invalid_currency' : 'missing_price');
}

export function defineProvider(opts: DefineProviderOptions): Provider {
  const definition: ProviderDefinition = { enabled: true, ...opts.definition, hasLiveFetch: typeof opts.fetch === 'function' };

  function normalize(raw: RawListing[], query: SearchQuery, live: boolean) {
    return normalizeMany(live ? raw.filter(usableLiveRow) : raw, {
      provider: { id: definition.id, name: definition.name, tier: definition.tier, region: definition.regions[0], favicon: definition.favicon },
      kind: query.mode,
      conditionMap: opts.conditionMap,
      defaultCurrency: definition.currency,
      targetCurrency: query.currency,
      keepRaw: process.env.PC_SCOUT_KEEP_RAW === '1',
    }, live ? rejectedLiveRow : undefined);
  }

  return {
    definition,
    supports(query: SearchQuery): boolean {
      if (!definition.enabled || (scoutMode() === 'live' && providerReadiness({ definition }) !== 'ready')) return false;
      if (!supportsListingFilters(definition, query)) return false;
      if (opts.supports && !opts.supports(query)) return false;
      const kind = query.mode === 'pc' ? 'pc' : 'part';
      if (!definition.kinds.includes(kind)) return false;
      if (kind === 'part' && definition.categories?.length) {
        const cat = (query as { category?: string }).category;
        if (cat && !definition.categories.includes(cat as never)) return false;
      }
      if (query.excludeProviders?.includes(definition.id)) return false;
      if (query.includeProviders?.length && !query.includeProviders.includes(definition.id)) return false;
      if (query.providerTiers?.length && !query.providerTiers.includes(definition.tier)) return false;
      if (query.regions?.length && !definition.regions.includes('*') && !definition.regions.some((r) => query.regions!.includes(r))) return false;
      return true;
    },

    async search(ctx: SearchContext): Promise<ProviderResult> {
      if (!definition.enabled) return { listings: [] };
      const live = scoutMode() === 'live';
      let raw: RawListing[];
      let pages = 1;
      let truncated = false;
      const limit = Math.max(0, Math.floor(ctx.limit));
      if (!limit) return { listings: [], pages: 0, truncated: true, rawReceived: 0, rejected: 0 };
      if (live) {
        const state = providerReadiness({ definition });
        if (state !== 'ready' || !opts.fetch) throw Object.assign(new Error(state), { code: state });
        raw = await withAdapter(definition.id, () => opts.fetch!({
          ...ctx,
          progress: (update) => {
            if (update.pages !== undefined) pages = update.pages;
            if (update.phase === 'partial') truncated = true;
            ctx.progress?.(update);
          },
        }));
      } else {
        const behavior = opts.fixtureBehavior ?? 'normal';
        if (behavior === 'needs_credentials') throw Object.assign(new Error('needs_credentials'), { code: 'needs_credentials' });
        ctx.progress?.({ phase: 'fetching' });
        await simulateNetwork(behavior, ctx.signal);
        if (behavior === 'empty') { raw = []; }
        else {
          const kind = definition.kinds.includes('pc') && (ctx.query as { mode?: string }).mode === 'pc' ? 'pc' : 'part';
          const category = (ctx.query as { category?: string }).category ?? definition.categories?.[0];
          raw = generateFixtureListings({
            providerId: definition.id, providerName: definition.name, kind,
            category, query: ctx.query.q, count: opts.fixtureCount ?? Math.min(ctx.limit, 40),
            currency: definition.currency,
          });
        }
      }

      ctx.progress?.({ phase: 'parsing' });
      if (!Array.isArray(raw)) invalidLayout('Invalid provider result');
      const input = raw.slice(0, limit);
      if (live && raw.length > input.length) countQuality('capped', raw.length - input.length);
      const listings = normalize(input, ctx.query, live);
      return {
        listings, pages,
        rawReceived: input.length,
        rejected: input.length - listings.length,
        truncated: truncated || ctx.signal.aborted || raw.length > limit,
      };
    },

    async probe(signal: AbortSignal): Promise<ProviderProbe> {
      const { tier } = definition;
      const state = providerReadiness({ definition });
      if (state !== 'ready') return { ok: false, tier, state };
      if (scoutMode() !== 'live' || !opts.fetch) return { ok: false, tier, state: 'unprobed' };
      try {
        const query: SearchQuery = opts.probeQuery ?? (definition.kinds.includes('pc')
          ? { mode: 'pc', limit: 10 } : { mode: 'part', limit: 10 });
        let partial = false;
        const raw = await withAdapter(definition.id, () => opts.fetch!({
          query, signal, budgetMs: 8000, limit: 10, now: Date.now, log: () => {},
          progress: update => { if (update.phase === 'partial') partial = true; },
        }));
        signal.throwIfAborted();
        const usable = normalize(raw, query, true).filter(row => offerCandidate(row)).length;
        return {
          tier, received: raw.length, usable, ok: usable > 0,
          ...(partial ? { detail: 'partial' } : {}),
          state: usable > 0 ? 'usable' : raw.length ? 'rejected' : 'empty',
        };
      } catch (error) {
        // Only closed transport codes can leave the adapter. Errors can include credentials.
        const detail = signal.aborted || (error instanceof Error && error.name === 'AbortError') ? 'timeout'
          : error instanceof ProviderHttpError && error.message === 'disallowed by robots.txt' ? 'policy_block'
          : error instanceof ProviderHttpError && error.message === 'circuit open' ? 'circuit_open'
          : error instanceof ProviderHttpError && /^[1-5][0-9]{2}$/.test(String(error.status)) ? 'http_' + error.status
          : 'fetch_or_parse_error';
        return { ok: false, tier, state: 'failed', detail };
      }
    },
  };
}
