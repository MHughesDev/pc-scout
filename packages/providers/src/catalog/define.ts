import type {
  Provider, ProviderDefinition, SearchContext, SearchQuery, ProviderResult, RawListing,
} from '@pc-scout/core';
import { normalizeMany } from '@pc-scout/core';
import { generateFixtureListings, simulateNetwork } from '../fixtures/generator.js';

export type FixtureBehavior = 'normal' | 'slow' | 'flaky' | 'empty' | 'error' | 'needs_credentials';

export interface DefineProviderOptions {
  definition: Omit<ProviderDefinition, 'enabled'> & { enabled?: boolean };
  /** How to decide this provider can serve a query; default: kind + category match. */
  supports?: (query: SearchQuery) => boolean;
  /**
   * Real fetch implementation. When PC_SCOUT_MODE=fixtures (or this is
   * omitted), a deterministic fixture corpus is served instead so the whole
   * pipeline is exercisable without network access.
   */
  fetch?: (ctx: SearchContext) => Promise<RawListing[]>;
  /** Demo-mode behavior knob, ignored when `fetch` is used live. */
  fixtureBehavior?: FixtureBehavior;
  fixtureCount?: number;
  conditionMap?: Record<string, import('@pc-scout/core').Condition>;
}

function credentialsPresent(def: ProviderDefinition): boolean {
  if (!def.credentials) return true;
  return def.credentials.env.every((k) => Boolean(process.env[k]));
}

function isFixtureMode(): boolean {
  return (process.env.PC_SCOUT_MODE ?? 'fixtures') === 'fixtures';
}

export function defineProvider(opts: DefineProviderOptions): Provider {
  const definition: ProviderDefinition = { enabled: true, ...opts.definition };

  return {
    definition,
    supports(query: SearchQuery): boolean {
      if (opts.supports) return opts.supports(query);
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
      if (definition.credentials && !credentialsPresent(definition)) {
        throw Object.assign(new Error('needs_credentials'), { code: 'needs_credentials' });
      }

      let raw: RawListing[];
      if (opts.fetch && !isFixtureMode()) {
        raw = await opts.fetch(ctx);
      } else {
        const behavior = opts.fixtureBehavior ?? 'normal';
        if (behavior === 'needs_credentials' && !credentialsPresent(definition)) {
          throw Object.assign(new Error('needs_credentials'), { code: 'needs_credentials' });
        }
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
      const kind = (ctx.query as { mode?: string }).mode === 'pc' ? 'pc' : 'part';
      const listings = normalizeMany(raw, {
        provider: { id: definition.id, name: definition.name, tier: definition.tier, region: definition.regions[0], favicon: definition.favicon },
        kind,
        conditionMap: opts.conditionMap,
        defaultCurrency: definition.currency,
        targetCurrency: ctx.query.currency,
        keepRaw: process.env.PC_SCOUT_KEEP_RAW === '1',
      });
      return { listings, pages: 1 };
    },

    async probe(signal: AbortSignal): Promise<{ ok: boolean; detail?: string; tier?: ProviderDefinition['tier'] }> {
      if (isFixtureMode()) return { ok: true, detail: 'fixture mode', tier: definition.tier };
      if (!opts.fetch) return { ok: true, detail: 'fixture-only provider', tier: definition.tier };
      try {
        await opts.fetch({
          query: definition.kinds.includes('pc') ? ({ mode: 'pc', limit: 1 } as SearchQuery) : ({ mode: 'part', limit: 1 } as SearchQuery),
          signal, budgetMs: 8000, limit: 1, now: () => Date.now(), log: () => {},
        });
        return { ok: true, tier: definition.tier };
      } catch (err) {
        return { ok: false, detail: (err as Error).message, tier: definition.tier };
      }
    },
  };
}
