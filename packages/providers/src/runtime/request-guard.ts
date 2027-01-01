import { AsyncLocalStorage } from 'node:async_hooks';
import { countQuality } from './quality.js';

/** Numeric offsets only, owned by a single scheduled Best Buy request. */
export interface ScheduledPage { first: number; next?: number }

type Reservation = (() => void) | (() => Promise<void>);

interface RequestGuard {
  bestBuyPage?: ScheduledPage;
  reserve: Reservation;
  onRetryAfter?: (minimumMs: number) => void;
}

const active = new AsyncLocalStorage<RequestGuard>();

/** Scope a durable reservation to one scheduled source. Calls
 * started by other workers and interactive searches keep their own scope. */
export function withRequestGuard<T>(
  reserve: Reservation, run: () => T, onRetryAfter?: (minimumMs: number) => void, bestBuyPage?: ScheduledPage,
): T {
  return active.run({ reserve, onRetryAfter, bestBuyPage }, run);
}

export const bestBuyPage = () => active.getStore()?.bestBuyPage;
export const guarded = () => active.getStore() !== undefined;

/** A rejected reservation is neither a network error nor a breaker failure. */
export class RequestDenied extends Error {}

/** One reservation per wire attempt, including OAuth, robots and retries.
 * Automatic redirects would spend extra requests outside the guard. */
export function transportFetch(url: string, init: RequestInit): Promise<Response> {
  init.signal?.throwIfAborted();
  const guard = active.getStore();
  const send = () => {
    init.signal?.throwIfAborted();
    countQuality('requests');
    countQuality('successfulRequests', 0);
    return fetch(url, guard ? { ...init, redirect: 'manual' } : init).then(response => {
      if (response.ok) countQuality('successfulRequests');
      return response;
    });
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

/** RFC 9110 Retry-After is either delay seconds or an HTTP date. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const input = value.trim();
  if (/^\d+$/.test(input)) return Number(input) * 1000;
  const at = Date.parse(input);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** Return true when the worker has taken responsibility for the delay.
 * Do not sleep on a lease or immediately retry if persistence fails. */
export function deferRetry(minimumMs?: number): boolean {
  const save = active.getStore()?.onRetryAfter;
  if (!save || !minimumMs) return false;
  try { save(Math.min(minimumMs, Number.MAX_SAFE_INTEGER - Date.now())); }
  catch { throw new RequestDenied('Scheduled cooldown unavailable'); }
  return true;
}
