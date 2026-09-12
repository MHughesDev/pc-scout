import { randomUUID } from 'node:crypto';
import type {
  Listing, Provider, ProviderRunStatus, ProviderState, SearchEvent, SearchQuery, SearchStats,
} from '@pc-scout/core';
import { buildCohort, dedupeListings, filterListings, scoreListings, sortListings } from '@pc-scout/core';
import { convert } from '@pc-scout/core';
import { defaultRegistry, type ProviderRegistry } from '@pc-scout/providers';

export interface RunSearchOptions {
  query: SearchQuery;
  registry?: ProviderRegistry;
  signal?: AbortSignal;
  /** Wall clock budget for the whole search. Individual providers get a share of this. */
  budgetMs?: number;
  /** Max providers fanned out to, after ranking by expected tier/latency. */
  maxConcurrent?: number;
  onEvent: (event: SearchEvent) => void;
}

const DEFAULT_BUDGET_MS = 25_000;
const DEFAULT_CONCURRENCY = 24;

/** Providers are scheduled best-tier-first so the fastest, cleanest data lands first. */
const TIER_ORDER = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];

function classifyError(err: unknown): ProviderState {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code;
  if (code === 'needs_credentials' || msg === 'needs_credentials') return 'needs_credentials';
  if ((err as Error)?.name === 'AbortError') return 'timeout';
  if (msg.includes('circuit open')) return 'circuit_open';
  if (msg.includes('rate limited') || msg.includes('429')) return 'rate_limited';
  return 'error';
}

/**
 * Runs one search across every applicable provider at once. Nothing here
 * blocks on the slowest member: each provider gets its own abort-scoped
 * budget, failures are isolated, and results stream out via `onEvent` as
 * they land so the UI can start rendering within a few hundred milliseconds.
 */
export async function runSearch(opts: RunSearchOptions): Promise<SearchStats> {
  const searchId = randomUUID();
  const registry = opts.registry ?? defaultRegistry;
  const budgetMs = opts.budgetMs ?? opts.query.budgetMs ?? DEFAULT_BUDGET_MS;
  const maxConcurrent = opts.maxConcurrent ?? opts.query.maxProviders ?? DEFAULT_CONCURRENCY;
  const startedAt = Date.now();

  const candidates = registry.enabled().filter((p) => p.supports(opts.query));
  const planned = candidates
    .sort((a, b) => TIER_ORDER.indexOf(a.definition.tier) - TIER_ORDER.indexOf(b.definition.tier))
    .slice(0, maxConcurrent);

  opts.onEvent({
    type: 'search.started',
    searchId,
    query: opts.query,
    startedAt: new Date(startedAt).toISOString(),
    providers: planned.map((p) => ({
      providerId: p.definition.id, name: p.definition.name, tier: p.definition.tier,
      cost: p.definition.cost, regions: p.definition.regions, state: 'queued',
    })),
  });

  const statuses = new Map<string, ProviderRunStatus>();
  for (const p of planned) {
    statuses.set(p.definition.id, {
      providerId: p.definition.id, name: p.definition.name, tier: p.definition.tier, cost: p.definition.cost,
      state: 'queued', fetched: 0, kept: 0, pages: 0, elapsedMs: 0,
    });
  }

  const allListings: Listing[] = [];
  const controller = new AbortController();
  opts.signal?.addEventListener('abort', () => controller.abort(), { once: true });
  const globalDeadline = setTimeout(() => controller.abort(), budgetMs + 2000);

  let done = 0;
  let totalFetched = 0;
  let totalKept = 0;

  const emitStatus = (id: string) => opts.onEvent({ type: 'provider.status', status: statuses.get(id)! });
  const emitProgress = () => opts.onEvent({
    type: 'search.progress', done, total: planned.length, totalFetched, totalKept,
    duplicatesMerged: 0, elapsedMs: Date.now() - startedAt,
  });

  async function runOne(provider: Provider): Promise<void> {
    const id = provider.definition.id;
    const status = statuses.get(id)!;
    const providerController = new AbortController();
    const onAbort = () => providerController.abort();
    controller.signal.addEventListener('abort', onAbort, { once: true });
    const providerTimeout = setTimeout(() => providerController.abort(), budgetMs);
    const startedAtP = Date.now();

    status.state = 'fetching';
    emitStatus(id);

    try {
      const result = await provider.search({
        query: opts.query,
        signal: providerController.signal,
        budgetMs,
        limit: opts.query.perProviderLimit ?? opts.query.limit ?? 100,
        now: () => Date.now(),
        log: () => {},
        progress: (p) => {
          if (p.phase) status.phase = p.phase;
          if (p.fetched !== undefined) status.fetched = p.fetched;
          if (p.pages !== undefined) status.pages = p.pages;
          status.elapsedMs = Date.now() - startedAtP;
          emitStatus(id);
        },
      });

      status.fetched = result.listings.length;
      status.kept = result.listings.length;
      status.pages = result.pages ?? 1;
      status.elapsedMs = Date.now() - startedAtP;
      status.state = 'done';
      totalFetched += result.listings.length;
      totalKept += result.listings.length;
      allListings.push(...result.listings);
      emitStatus(id);
      if (result.listings.length) opts.onEvent({ type: 'results.batch', providerId: id, listings: result.listings });
    } catch (err) {
      status.state = classifyError(err);
      status.error = err instanceof Error ? err.message : String(err);
      status.elapsedMs = Date.now() - startedAtP;
      emitStatus(id);
    } finally {
      clearTimeout(providerTimeout);
      controller.signal.removeEventListener('abort', onAbort);
      done += 1;
      emitProgress();
    }
  }

  // Bounded concurrency: don't open more sockets than the pool allows even
  // though every provider is "fired at once" conceptually.
  const POOL = 16;
  let cursor = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const idx = cursor++;
      if (idx >= planned.length) return;
      await runOne(planned[idx]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(POOL, planned.length) }, worker));
  clearTimeout(globalDeadline);

  // Post-filter (residual facets any provider couldn't push down), score, dedupe, sort.
  const filtered = filterListings(allListings, opts.query);
  const cohort = buildCohort(filtered);
  scoreListings(filtered, opts.query, cohort);
  const sorted = sortListings(filtered, opts.query.sort);
  const { groups, singletons } = opts.query.groupDuplicates === false
    ? { groups: [], singletons: sorted }
    : dedupeListings(sorted);

  if (opts.query.groupDuplicates !== false) {
    opts.onEvent({ type: 'results.merged', groups, removedIds: [] });
  }

  const limited = (opts.query.limit ?? 500);
  const finalSingles = singletons.slice(0, limited);
  if (finalSingles.length) opts.onEvent({ type: 'results.batch', providerId: '__final__', listings: finalSingles });

  const prices = filtered.map((l) => convert(l.totalPrice ?? l.price, 'USD').amount).sort((a, b) => a - b);
  const priceStats = prices.length
    ? { min: prices[0]!, median: prices[Math.floor(prices.length / 2)]!, max: prices[prices.length - 1]!, currency: 'USD' }
    : undefined;

  const stats: SearchStats = {
    durationMs: Date.now() - startedAt,
    providersPlanned: planned.length,
    providersSucceeded: [...statuses.values()].filter((s) => s.state === 'done').length,
    providersFailed: [...statuses.values()].filter((s) => !['done', 'queued'].includes(s.state)).length,
    totalFetched,
    totalKept: filtered.length,
    duplicatesMerged: Math.max(0, sorted.length - (groups.length + singletons.length)),
    byProvider: [...statuses.values()],
    priceStats,
  };
  opts.onEvent({ type: 'search.completed', stats });
  return stats;
}
