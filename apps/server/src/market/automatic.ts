import { catchUp, directory } from './refresh.mjs';

const hour = 3_600_000;
type Result = 'waiting' | 'running' | 'current' | 'updated' | 'failed' | 'interrupted' | 'unavailable';
export interface Schedule {
  state: Result;
  attempted: number | null;
  succeeded: number | null;
  next: number;
  installed: number;
  remaining: number | null;
  failures: number;
  cached: boolean;
  retryAfter: number | null;
}

export function automaticEnabled(env = process.env) {
  return env.PC_SCOUT_MODE === 'live' && env.PC_SCOUT_MARKET_AUTO === '1';
}

export interface ScheduleStore {
  claim(at: number): boolean;
  progress(at: number, count: number, remaining: number): void;
  finish(at: number, now: number, outcome: 'failed' | 'interrupted' | 'success' | 'cached', remaining?: number): void;
  read(now: number): Schedule;
  close(): void;
}

/** The server never runs a catch-up from a user request. The OS-backed schedule
 * and the 120-second network deadline apply even when multiple apps share a folder. */
export class AutomaticMarket {
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private stopSignal = new AbortController();

  constructor(
    private readonly store: ScheduleStore,
    private readonly folder = directory(),
    private readonly request = fetch,
    private readonly now = Date.now,
  ) {}

  status() {
    return this.store.read(this.now());
  }

  start() {
    if (this.timer || this.stopSignal.signal.aborted) return;
    const poll = async () => {
      try { await this.tick(); }
      catch { /* A busy or inaccessible store cannot authorize a download. */ }
      if (!this.stopSignal.signal.aborted) this.timer = setTimeout(poll, 60_000).unref();
    };
    this.timer = setTimeout(poll, 0).unref();
  }

  tick() {
    if (this.stopSignal.signal.aborted || this.pending) return Promise.resolve();
    this.pending = this.work().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async work() {
    const at = this.now();
    if (!this.store.claim(at)) return;
    const signal = this.stopSignal.signal;
    try {
      const result = await catchUp({
        folder: this.folder, signal, request: this.request, now: this.now,
        onInstalled: (count, remaining) => this.store.progress(at, count, remaining),
      });
      signal.throwIfAborted();
      this.store.finish(at, this.now(), result.cached ? 'cached' : 'success', result.remaining.length);
    } catch {
      this.store.finish(at, this.now(), signal.aborted ? 'interrupted' : 'failed');
    }
  }

  async close() {
    clearTimeout(this.timer);
    this.stopSignal.abort();
    try { await this.pending; } finally { this.store.close(); }
  }
}

export function nextCheck(now: number, failures: number, backlog: boolean) {
  const hours = failures ? Math.min(24, 2 ** (failures - 1)) : backlog ? 1 : 24;
  return now + hours * hour;
}
