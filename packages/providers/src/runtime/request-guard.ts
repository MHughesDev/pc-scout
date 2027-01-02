import { AsyncLocalStorage } from 'node:async_hooks';
import { countQuality } from './quality.js';
import { BudgetDenied, budgetDispatch, wireIdentity } from './wire-budget.mjs';

/** Numeric offsets only, owned by a single scheduled Best Buy request. */
export interface ScheduledPage { first: number; next?: number }

type Reservation = (() => void) | (() => Promise<void>);

interface RequestGuard {
  channel: 'scheduled' | 'interactive';
  bestBuyPage?: ScheduledPage;
  reserve: Reservation;
  onRetryAfter?: (minimumMs: number) => void;
}

const active = new AsyncLocalStorage<RequestGuard>();
const adapter = new AsyncLocalStorage<string>();

// OAuth and robots transports may use their own rate-limiter key. Attribute
// every request to the initiating adapter, including concurrent searches.
export function withAdapter<T>(provider: string, run: () => T) {
  return adapter.run(provider, run);
}

export function requestIdentity(url: string) {
  return wireIdentity(active.getStore()?.channel ?? 'interactive', adapter.getStore(), url);
}

/** Scope a durable reservation to one scheduled source. Calls
 * started by other workers and interactive searches keep their own scope. */
export function withRequestGuard<T>(
  reserve: Reservation, run: () => T, onRetryAfter?: (minimumMs: number) => void, bestBuyPage?: ScheduledPage,
  channel: RequestGuard['channel'] = 'interactive',
): T {
  return active.run({ reserve, onRetryAfter, bestBuyPage, channel }, run);
}

export const bestBuyPage = () => active.getStore()?.bestBuyPage;
export const guarded = () => active.getStore() !== undefined;

/** A rejected reservation is neither a network error nor a breaker failure. */
export class RequestDenied extends Error {}

/** One reservation per wire attempt, including OAuth, robots and retries.
 * Automatic redirects would spend extra requests outside the guard. */
export function transportFetch(url: string, init: RequestInit, retry = false): Promise<Response> {
  init.signal?.throwIfAborted();
  const guard = active.getStore();
  const dispatch = () => {
    init.signal?.throwIfAborted();
    countQuality('requests');
    if (retry) countQuality('retryRequests');
    countQuality('successfulRequests', 0);
    return fetch(url, guard ? { ...init, redirect: 'manual' } : init).then(response => {
      if (response.ok) countQuality('successfulRequests');
      return response;
    });
  };
  const send = () => {
    const path = process.env.PC_SCOUT_BUDGET_DB;
    if (path === undefined) return dispatch();
    try {
      return budgetDispatch(path, requestIdentity(url), init.signal, dispatch).catch(error => {
        if (error instanceof BudgetDenied) throw new RequestDenied('Shared accounting unavailable');
        throw error;
      });
    }
    catch { init.signal?.throwIfAborted(); throw new RequestDenied('Shared request denied'); }
  };
  if (guard) {
    // Synchronous guards still fail synchronously. A pending reservation must
    // settle before the first byte is sent or a wire attempt is counted.
    const deny = (): never => { throw new RequestDenied('Scheduled request denied'); };
    let reservation;
    try { reservation = guard.reserve(); } catch { return deny(); }
    if (reservation instanceof Promise) return reservation.then(send, deny);
  }
  return send();
}

export { retryAfterMs } from './response-policy.mjs';

/** Return true when the worker has taken responsibility for the delay.
 * Do not sleep on a lease or immediately retry if persistence fails. */
export function deferRetry(minimumMs?: number): boolean {
  const save = active.getStore()?.onRetryAfter;
  if (!save || !minimumMs) return false;
  try { save(Math.min(minimumMs, Number.MAX_SAFE_INTEGER - Date.now())); }
  catch { throw new RequestDenied('Scheduled cooldown unavailable'); }
  return true;
}
