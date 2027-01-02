import { DEFAULT_QUERY, type Listing, type ProviderRunStatus } from '@pc-scout/core';
import { runSearch, type ReadFx } from '@pc-scout/engine';
import {
  defaultRegistry, providerReadiness, ProviderRegistry, scoutMode, withRequestGuard,
} from '@pc-scout/providers';
import { retryWriter } from './retry.js';
import { type CollectionQueue, type Job, type Limits, requestLimits } from './queue.js';

export function scheduledEnabled() {
  return scoutMode() === 'live' && process.env.PC_SCOUT_SCHEDULED === '1';
}

interface Options {
  readFx?: ReadFx;
  registry?: ProviderRegistry;
  now?: () => number;
  random?: () => number;
  limits?: Limits;
  onFailure?: () => void;
  onReserved?: () => void;
  onDeferred?: () => void;
  onCommit?: (result: ReturnType<CollectionQueue['finish']>) => void;
}

/** A pump processes one source per turn. More processes can share a local WAL
 * database. Each search has just one lease across all workers and retries. */
export class CollectionWorker {
  private readonly now: () => number;
  private readonly limits: Limits;
  private active?: { job: Job; controller: AbortController };
  private pending?: Promise<boolean>;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(private readonly queue: CollectionQueue, private readonly options: Options = {}) {
    this.now = options.now ?? Date.now;
    this.limits = options.limits ?? requestLimits();
  }

  start() {
    if (this.timer || this.stopped || !scheduledEnabled()) return;
    const poll = async () => {
      let delay = 5000;
      try { if (await this.tick()) delay = 100; }
      catch { this.options.onFailure?.(); }
      if (!this.stopped) this.timer = setTimeout(poll, delay).unref();
    };
    this.timer = setTimeout(poll, 0).unref();
  }

  tick(): Promise<boolean> {
    if (this.pending || this.stopped || !scheduledEnabled()) return Promise.resolve(false);
    this.pending = this.processOne().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  cancelIfRevoked(id: string) {
    const current = this.active;
    if (current?.job.searchId === id && !this.queue.owns(current.job, this.now())) current.controller.abort();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.active?.controller.abort();
    await this.pending;
  }

  private readonly eligible = (job: Job) => {
    const provider = (this.options.registry ?? defaultRegistry).get(job.provider);
    const d = provider?.definition;
    return !!(scheduledEnabled() && !this.stopped && d && provider && d.id === job.provider &&
      d.cost !== 'paid' && d.credentials?.free !== false && providerReadiness(provider) === 'ready' &&
      provider.supports({ ...DEFAULT_QUERY, ...job.query, includeProviders: [job.provider] }));
  };

  private async processOne() {
    const job = await retryWriter(() => this.stopped || !scheduledEnabled() ? undefined : this.queue.claim(this.now(), {
      limits: this.limits, eligible: this.eligible, clock: this.now,
    }));
    if (!job) return false;
    if (this.queue.awarded(job)) this.options.onReserved?.();
    if (this.stopped || !scheduledEnabled()) {
      this.queue.release(job);
      return false;
    }
    job.clock = this.now;
    const controller = new AbortController();
    this.active = { job, controller };
    const check = setInterval(() => {
      try { this.cancelIfRevoked(job.searchId); }
      catch { controller.abort(); }
    }, 1000).unref();
    try {
      await this.collect(job, controller.signal);
      return true;
    } finally {
      clearInterval(check);
      this.active = undefined;
      // A clean shutdown yields immediately. On crash or write failure the
      // durable lease expires and a different worker can resume this source.
      if (controller.signal.aborted) this.queue.release(job);
      controller.abort();
    }
  }

  private async collect(job: Job, signal: AbortSignal) {
    const startedMs = this.now();
    const source = job.provider;
    const until = this.queue.awarded(job) ? 0 : this.queue.blockedUntil(source, this.limits, startedMs);
    if (until > startedMs) {
      const deferred = await retryWriter(() => {
        if (signal.aborted || !this.queue.owns(job, this.now())) return false;
        this.queue.defer(job, this.now(), until);
        return true;
      });
      if (deferred) this.options.onDeferred?.();
      return;
    }
    const provider = (this.options.registry ?? defaultRegistry).get(source);
    const query = { ...DEFAULT_QUERY, ...job.query, includeProviders: [source] };
    const d = provider?.definition;
    const listings: Listing[] = [];
    const matched = new Set<string>();
    let status: ProviderRunStatus = {
      providerId: source, name: d?.name ?? source, tier: d?.tier ?? 'T1', cost: d?.cost ?? 'free_open',
      state: 'disabled', fetched: 0, kept: 0, pages: 0, elapsedMs: 0,
    };
    let retryAfter = 0;
    const reserve = async () => {
      const denied = await retryWriter(() => {
        signal.throwIfAborted();
        if (!scheduledEnabled()) throw new Error('Collection disabled');
        const awarded = this.queue.awarded(job);
        const until = this.queue.reserve(job, this.limits, this.now(), this.eligible);
        if (!until && !awarded) this.options.onReserved?.();
        return until;
      });
      if (denied) {
        retryAfter = denied;
        throw new Error('Request budget exhausted');
      }
    };
    const cooldown = (delay: number) => {
      signal.throwIfAborted();
      const now = this.now();
      this.queue.cooldown(source, now, delay);
      retryAfter = Math.min(8_640_000_000_000_000, now + Math.ceil(delay));
    };
    if (provider && d && d.id === source && d.cost !== 'paid' && d.credentials?.free !== false) {
      const readiness = providerReadiness(provider);
      if (readiness === 'needs_credentials') status.state = 'needs_credentials';
      if (readiness === 'ready') {
        try {
          // An isolated registry enforces the approved source even if a future
          // adapter ignores the includeProviders filter in supports().
          const stats = await withRequestGuard(reserve, () => runSearch({
            searchId: job.runId, query, signal, registry: new ProviderRegistry([provider]),
            budgetMs: query.budgetMs, maxConcurrent: 1, readFx: this.options.readFx,
            onEvent: event => {
              if (event.type === 'results.batch' && event.providerId === source) {
                for (const listing of event.listings) listings.push(listing);
                for (const id of event.matchedIds ?? []) matched.add(id);
              }
            },
          }), cooldown, job.page, 'scheduled');
          status = stats.byProvider[0] ?? { ...status, state: 'not_applicable' };
        } catch {
          status.state = 'error';
        }
      }
    }
    const finishedMs = this.now();
    const result = await retryWriter(() => {
      if (signal.aborted || !this.queue.owns(job, this.now())) return;
      if (!scheduledEnabled()) {
        this.queue.release(job);
        return;
      }
      return this.queue.finish(job, {
        id: job.runId, mode: 'live', kind: query.mode, startedMs, finishedMs,
        outcome: status.state === 'done' ? 'completed' : 'error',
        providers: [status], batches: new Map([[source, listings]]),
      }, retryAfter, this.options.random, matched);
    });
    if (result) this.options.onCommit?.(result);
  }
}
