import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import type {
  Listing, ListingGroup, Provider, ProviderPlanEntry, ProviderResult, ResultRow, ProviderRunStatus, ProviderState, SearchEvent, SearchQuery, SearchStats,
} from '@pc-scout/core';
import { useSearchRates, offerCandidate, buildCohort, tryConvert, dedupeListings, filterListings, scoreListings, sortListings } from '@pc-scout/core';
import { defaultRegistry, providerReadiness, scoutMode, startProviderQuality, type ProviderRegistry } from '@pc-scout/providers';
import { measureDisplay } from './display-counts.js';
import { computeFacetCounts } from './facet-counts.js';

export type ReadFx = (now: number) => { rates: Record<string, number>; asOf: number; maxAgeMs: number } | null;

const exchange = new AsyncLocalStorage<Readonly<Record<string, number>>>();
const nativeOnly = Object.freeze({ USD: 1 });
useSearchRates(() => exchange.getStore() ?? (scoutMode() === 'live' ? nativeOnly : undefined));

export interface RunSearchOptions {
  /** Trusted local evidence, outside the user-supplied query. */
  readFx?: ReadFx;
  /** Use the caller's durable run ID when one exists. */
  searchId?: string;
  query: SearchQuery;
  registry?: ProviderRegistry;
  signal?: AbortSignal;
  /** Wall clock budget for the whole search. Individual providers get a share of this. */
  budgetMs?: number;
  /** Simultaneous in-flight adapters. Does not truncate the candidate list. */
  maxConcurrent?: number;
  /** Private search session sink. Never send the full set over SSE or persist it as observations. */
  retainRanked?: (rows: readonly ResultRow[], size: number) => string | undefined;
  onEvent: (event: SearchEvent) => void;
}

const DEFAULT_BUDGET_MS = 25_000;
const MAX_WORKERS = 16;

function count(value: number | undefined, fallback: number, maximum: number): number {
  return value === undefined || !Number.isFinite(value)
    ? fallback : Math.max(0, Math.min(maximum, Math.floor(value)));
}

function planEntry(p: Provider, state: ProviderState, reason?: string): ProviderPlanEntry {
  const { id, name, tier, cost, regions } = p.definition;
  return { providerId: id, name, tier, cost, regions, state, reason };
}

function planSources(registry: ProviderRegistry, query: SearchQuery) {
  const candidates: Provider[] = [];
  const skipped: ProviderPlanEntry[] = [];
  for (const provider of registry.all()) {
    if (!provider.definition.enabled) {
      skipped.push(planEntry(provider, 'disabled', 'disabled'));
      continue;
    }
    try {
      const readiness = scoutMode() === 'live' ? providerReadiness(provider) : 'ready';
      if (readiness === 'ready' && provider.supports(query)) {
        candidates.push(provider);
        continue;
      }
      const state = readiness === 'needs_credentials' ? 'needs_credentials' : 'not_applicable';
      skipped.push(planEntry(provider, state, readiness === 'ready' ? 'query_scope' : readiness));
    } catch {
      skipped.push(planEntry(provider, 'skipped', 'eligibility_error'));
    }
  }
  candidates.sort((a, b) => TIER_ORDER.indexOf(a.definition.tier) - TIER_ORDER.indexOf(b.definition.tier));
  const cap = count(query.maxProviders, candidates.length, candidates.length);
  for (const provider of candidates.slice(cap)) skipped.push(planEntry(provider, 'skipped', 'provider_limit'));
  return { planned: candidates.slice(0, cap), eligible: candidates.length, skipped };
}

/** Allow an abort-aware adapter one turn to return completed pages. A hung
 * adapter cannot monopolize a worker after the shared deadline. */
async function boundedSearch(signal: AbortSignal, run: () => Promise<ProviderResult>): Promise<ProviderResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const aborted = () => new DOMException('Search deadline', 'AbortError');
  if (signal.aborted) throw aborted();
  let expire!: () => void;
  const cutoff = new Promise<never>((_, reject) => {
    expire = () => { timer = setTimeout(() => reject(aborted()), 0); };
    signal.addEventListener('abort', expire, { once: true });
  });
  try {
    return await Promise.race([run(), cutoff]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', expire);
  }
}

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
  const startedAt = Date.now();
  if (scoutMode() !== 'live') return execute(opts, startedAt);
  // All providers and the final ranking use the same publication even if
  // a concurrent refresh succeeds during this search.
  let snapshot;
  try { snapshot = opts.readFx?.(startedAt); }
  catch { /* Failure to read a quote must not prevent native price collection. */ }
  const usable = snapshot && Number.isSafeInteger(snapshot.asOf) && snapshot.asOf > 0 &&
    snapshot.asOf <= startedAt && startedAt - snapshot.asOf <= snapshot.maxAgeMs && snapshot.rates.USD === 1
    ? snapshot : null;
  const rates = usable ? Object.freeze({ ...usable.rates }) : nativeOnly;
  return exchange.run(rates, () => execute(opts, startedAt, usable?.asOf ?? null));
}

async function execute(opts: RunSearchOptions, startedAt: number, fxAsOf?: number | null): Promise<SearchStats> {
  const searchId = opts.searchId ?? randomUUID();
  const registry = opts.registry ?? defaultRegistry;
  const budgetMs = count(opts.budgetMs ?? opts.query.budgetMs, DEFAULT_BUDGET_MS, 120_000);
  const deadline = startedAt + budgetMs;
  const workers = Math.max(1, count(opts.maxConcurrent, MAX_WORKERS, MAX_WORKERS));
  const { planned, eligible, skipped } = planSources(registry, opts.query);

  opts.onEvent({
    type: 'search.started',
    searchId,
    mode: scoutMode(),
    query: opts.query,
    startedAt: new Date(startedAt).toISOString(),
    providers: planned.map((p) => planEntry(p, 'queued')),
  });

  const statuses = new Map<string, ProviderRunStatus>();
  for (const p of planned) {
    statuses.set(p.definition.id, {
      providerId: p.definition.id, name: p.definition.name, tier: p.definition.tier, cost: p.definition.cost,
      state: 'queued', fetched: 0, kept: 0, pages: 0, elapsedMs: 0,
    });
  }

  const allListings = new Map<string, Listing>();
  const controller = new AbortController();
  const abort = () => controller.abort();
  setMaxListeners(workers + 1, controller.signal);
  if (opts.signal?.aborted) abort();
  else opts.signal?.addEventListener('abort', abort, { once: true });
  const globalDeadline = setTimeout(abort, Math.max(0, deadline - Date.now()));

  let attempted = 0;
  let done = 0;
  let totalFetched = 0;
  let totalKept = 0;

  const emitStatus = (id: string) => opts.onEvent({ type: 'provider.status', status: { ...statuses.get(id)! } });
  const emitProgress = (duplicatesMerged = 0) => opts.onEvent({
    type: 'search.progress', done, total: planned.length, totalFetched, totalKept,
    duplicatesMerged, elapsedMs: Date.now() - startedAt,
  });

  async function runOne(provider: Provider): Promise<void> {
    const id = provider.definition.id;
    const status = statuses.get(id)!;
    const startedAtP = Date.now();
    const remaining = deadline - startedAtP;
    if (controller.signal.aborted || remaining <= 0) {
      status.state = 'timeout';
      status.error = 'Deadline or cancellation before start';
      status.elapsedMs = startedAtP - startedAt;
      emitStatus(id);
      done += 1;
      emitProgress();
      return;
    }
    const providerController = new AbortController();
    const onAbort = () => providerController.abort();
    controller.signal.addEventListener('abort', onAbort, { once: true });
    status.state = 'fetching';
    attempted += 1;
    emitStatus(id);

    const quality = scoutMode() === 'live' ? startProviderQuality() : undefined;
    try {
      const search = () => provider.search({
        query: opts.query,
        signal: providerController.signal,
        budgetMs: remaining,
        limit: count(opts.query.perProviderLimit, 100, 500),
        now: () => Date.now(),
        log: () => {},
        progress: (p) => {
          if (providerController.signal.aborted || status.state !== 'fetching') return;
          if (p.phase && ['fetching', 'parsing', 'partial'].includes(p.phase)) status.phase = p.phase;
          if (p.fetched !== undefined) status.fetched = p.fetched;
          if (p.pages !== undefined) status.pages = p.pages;
          status.elapsedMs = Date.now() - startedAtP;
          emitStatus(id);
        },
      });
      const result = await boundedSearch(providerController.signal, () => quality ? quality.run(search) : search());

      if (quality) status.quality = quality.snapshot(result);
      status.fetched = result.listings.length;
      status.rawReceived = result.rawReceived;
      status.rejected = result.rejected;
      status.truncated = result.truncated || providerController.signal.aborted;
      if (status.truncated) status.phase = 'partial';
      // Cache evidence covers the entire attempt. Never give a cached preview
      // or grouped source the time at which an old page was normalized again.
      const q = status.quality;
      const readWarning: Listing['readWarning'] = !q ? undefined : q.cacheHits ? 'cached'
        : status.truncated || q.layoutErrors ? 'incomplete' : !q.requests ? 'unmeasured' : undefined;
      const listings = !readWarning ? result.listings : result.listings.map(listing => ({
        ...listing, readWarning, fetchedAt: readWarning === 'cached' ? undefined : listing.fetchedAt,
      }));
      // Never mutate an emitted batch while scoring or grouping later.
      const fresh: Listing[] = [];
      for (const listing of listings) {
        if (allListings.has(listing.id)) continue;
        const copy = { ...listing };
        allListings.set(listing.id, copy);
        fresh.push(copy);
      }
      const matchedIds = filterListings(fresh, opts.query).map((l) => l.id);
      status.kept = matchedIds.length;
      status.postFiltered = fresh.length - matchedIds.length;
      status.pages = result.pages ?? 1;
      status.elapsedMs = Date.now() - startedAtP;
      status.state = providerController.signal.aborted ? 'timeout' : 'done';
      totalFetched += result.listings.length;
      totalKept += status.kept;
      emitStatus(id);
      if (listings.length) opts.onEvent({ type: 'results.batch', providerId: id, listings, matchedIds });
    } catch (err) {
      status.state = providerController.signal.aborted ? 'timeout' : classifyError(err);
      if (quality) status.quality = quality.snapshot();
      status.fetched = 0;
      if (status.pages > 0) status.truncated = true;
      // A provider error may contain credential-bearing URLs. Expose only the classification.
      status.error = status.state === 'error' ? 'Provider request failed' : status.state;
      status.elapsedMs = Date.now() - startedAtP;
      emitStatus(id);
    } finally {
      controller.signal.removeEventListener('abort', onAbort);
      done += 1;
      emitProgress();
    }
  }

  // Bounded concurrency: don't open more sockets than the pool allows even
  // though every provider is "fired at once" conceptually.
  let cursor = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const idx = cursor++;
      if (idx >= planned.length) return;
      await runOne(planned[idx]!);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(workers, planned.length) }, worker));
  } finally {
    clearTimeout(globalDeadline);
    opts.signal?.removeEventListener('abort', abort);
  }

  // Recheck time-sensitive predicates at completion. Results include each
  // provider-scoped identity at most once even when grouping is disabled.
  const filtered = filterListings([...allListings.values()], opts.query);
  totalKept = filtered.length;
  const counts = new Map<string, number>();
  for (const listing of filtered) {
    const id = listing.provider.id;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [id, status] of statuses) {
    const kept = counts.get(id) ?? 0;
    if (status.kept !== kept) {
      status.postFiltered = (status.postFiltered ?? 0) + status.kept - kept;
      status.kept = kept;
      emitStatus(id);
    }
  }
  const currency = opts.query.currency ?? 'USD';
  const cohort = buildCohort(filtered, currency);
  scoreListings(filtered, opts.query, cohort);
  // All query comparators are stable. Resolve equal scores independently of adapter arrival order.
  filtered.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const sorted = sortListings(filtered, opts.query.sort, currency);
  const groups = opts.query.groupDuplicates === false ? [] : dedupeListings(sorted).groups;
  const bySource = new Map<string, ListingGroup>();
  for (const group of groups) {
    for (const source of group.sources) bySource.set(source.id, group);
  }

  // One limit across the interleaved stream of singletons and groups. The
  // first source in query order wins, even when relevance favors another.
  const emitted = new Set<string>();
  const ranked: ResultRow[] = [];
  const limit = Math.max(0, Math.floor(opts.query.limit ?? 500));
  for (const listing of sorted) {
    const group = bySource.get(listing.id);
    if (!group) ranked.push(listing);
    else if (!emitted.has(group.id)) {
      emitted.add(group.id);
      ranked.push({ ...group, primary: listing });
    }
  }
  const rows = ranked.slice(0, limit);
  const size = Math.min(50, limit);
  const token = size > 0 && ranked.length > size && !opts.signal?.aborted
    ? opts.retainRanked?.(ranked, size) : undefined;
  measureDisplay(statuses, allListings.values(), rows);
  const duplicatesMerged = bySource.size - groups.length;
  emitProgress(duplicatesMerged);
  opts.onEvent({ type: 'facets.updated', counts: computeFacetCounts(filtered) });
  opts.onEvent({ type: 'results.snapshot', rows });

  const prices = filtered.flatMap((l) => {
    const amount = opts.query.includeShippingInPrice ? l.totalPrice : l.price;
    if (!amount) return [];
    const converted = tryConvert(amount, currency);
    return converted && Number.isFinite(converted.amount) ? [converted.amount] : [];
  }).sort((a, b) => a - b);
  const middle = Math.floor(prices.length / 2);
  const priceStats = prices.length
    ? {
        min: prices[0]!,
        median: (prices[middle]! + prices[Math.floor((prices.length - 1) / 2)]!) / 2,
        max: prices.at(-1)!, currency,
      }
    : undefined;

  const liveHosts = new Set<string>();
  const withOffers = new Set<string>();
  const asOf = Date.now();
  let usableOffers = 0;
  for (const listing of allListings.values()) {
    if (!offerCandidate(listing, asOf)) continue;
    usableOffers++;
    withOffers.add(listing.provider.id);
    if (scoutMode() !== 'live') continue;
    try {
      const url = new URL(listing.url);
      if (url.protocol === 'https:' || url.protocol === 'http:') liveHosts.add(url.hostname);
    } catch { /* Do not infer a host from a malformed provider link. */ }
  }

  const stats: SearchStats = {
    ...(fxAsOf === undefined ? {} : { fxAsOf }),
    durationMs: Date.now() - startedAt,
    providersPlanned: planned.length,
    coverage: {
      registered: registry.count(), eligible, attempted, skipped,
      usableOffers, providersWithOffers: withOffers.size, liveOfferHosts: liveHosts.size,
    },
    providersSucceeded: [...statuses.values()].filter((s) => s.state === 'done').length,
    providersFailed: [...statuses.values()].filter((s) => !['done', 'queued'].includes(s.state)).length,
    totalFetched,
    totalKept: filtered.length,
    duplicatesMerged,
    resultCount: rows.length,
    depth: {
      normalized: allListings.size, filteredOut: allListings.size - filtered.length,
      groupedRows: ranked.length, outsideSnapshot: ranked.length - rows.length,
      adapterCapped: [...statuses.values()].reduce((n,p) => n + (p.quality?.capped ?? 0), 0),
      withoutCounters: [...statuses.values()].filter(p => !p.quality).length,
      timeouts: [...statuses.values()].filter(p => p.state === 'timeout').length,
      skippedBeforeStart: planned.length - attempted,
      partialWithoutTimeout: [...statuses.values()].filter(p => p.truncated && p.state !== 'timeout').length,
      ...(token ? {pages:{size,total:ranked.length,token}} : {}),
    },
    byProvider: [...statuses.values()],
    priceStats,
  };
  opts.onEvent({ type: 'search.completed', stats });
  return stats;
}
