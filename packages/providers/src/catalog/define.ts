import type {
  Provider, ProviderDefinition, SearchContext, SearchQuery, ProviderResult, RawListing, ProviderProbe,
} from '@pc-scout/core';
import { normalizeMany } from '@pc-scout/core';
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
  conditionMap?: Record<string, import('@pc-scout/core').Condition>;
}

export type ProviderReadiness = 'disabled' | 'fixture_only' | 'needs_credentials' | 'ready';

/** Only an explicit opt-in may initiate requests to a marketplace. */
export function scoutMode(): 'fixtures' | 'live' {
  return process.env.PC_SCOUT_MODE === 'live' ? 'live' : 'fixtures';
}

/** Live capability, independent of the active demo/live search mode. */
export function providerReadiness({ definition }: Pick<Provider, 'definition'>): ProviderReadiness {
  if (!definition.enabled) return 'disabled';
  if (!definition.hasLiveFetch) return 'fixture_only';
  if (definition.credentials?.env.some((k) => !process.env[k]?.trim())) return 'needs_credentials';
  return 'ready';
}

function usableLiveRow(row: RawListing): boolean {
  if (typeof row?.externalId !== 'string' || !row.externalId.trim() || /^(?:undefined|null)$/i.test(row.externalId.trim())) return false;
  try {
    const link = new URL(row.url);
    return ['http:', 'https:'].includes(link.protocol) && !link.username && !link.password
      && !/(^|\.)(?:invalid|example|localhost|test)\.?$/i.test(link.hostname);
  } catch {
    return false;
  }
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
    });
  }

  return {
    definition,
    supports(query: SearchQuery): boolean {
      if (!definition.enabled || (scoutMode() === 'live' && providerReadiness({ definition }) !== 'ready')) return false;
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
        raw = await opts.fetch({
          ...ctx,
          progress: (update) => {
            if (update.pages !== undefined) pages = update.pages;
            if (update.phase === 'partial') truncated = true;
            ctx.progress?.(update);
          },
        });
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
      const input = raw.slice(0, limit);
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
        const query: SearchQuery = definition.kinds.includes('pc')
          ? { mode: 'pc', limit: 10 } : { mode: 'part', limit: 10 };
        const raw = await opts.fetch({ query, signal, budgetMs: 8000, limit: 10, now: Date.now, log: () => {} });
        const usable = normalize(raw, query, true).length;
        return {
          tier, received: raw.length, usable, ok: usable > 0,
          state: usable > 0 ? 'usable' : raw.length ? 'rejected' : 'empty',
        };
      } catch {
        // Adapter failures may contain provider URLs with private credentials.
        return { ok: false, tier, state: 'failed', detail: signal.aborted ? 'timeout' : 'fetch or parse error' };
      }
    },
  };
}
