import { publicationRequest } from '@pc-scout/providers/wire-budget';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { cachedResponse, retryAfterMs } from '@pc-scout/providers';
import { dailyStatus, finishDay, requireLease, reserveDay } from './daily-state.js';
import { downloadCatalog } from './catalog/download.js';
import { catalogFolder, exclusive, installCatalog, reserveDownload } from './catalog/store.js';
import { downloadStorage } from './storage/release.js';
import { installStorage, storageFolder } from './storage/store.js';

export type Publisher = 'catalog' | 'storage';
export const publicationFolder = (source: Publisher, root?: string) =>
  source === 'catalog' ? catalogFolder(root) : storageFolder(root);

export interface DailyOptions { root?: string; now?: () => number; request?: typeof fetch; signal?: AbortSignal }

async function receive(source: Publisher, folder: string, request: typeof fetch,
  now: () => number, guard: (db: DatabaseSync) => void) {
  if (source === 'catalog') {
    const { bytes, sha256, count } = await downloadCatalog(request);
    return { ...installCatalog(bytes, sha256, count, folder, now(), guard), count, sha256 };
  }
  const release = await downloadStorage(request);
  return { ...release.meta, date: release.meta.through, added: installStorage(release, folder, guard) };
}

/** Both CLIs and automatic workers must pass through this reservation. The
 * existing downloaders still own URL, policy, license, hash and size checks. */
export function refreshDaily(source: Publisher, options: DailyOptions = {}) {
  const folder = publicationFolder(source, options.root);
  return runDaily(folder, options, (read, now, guard) => receive(source, folder, read, now, guard),
    publicationPeer(source, folder), source);
}

export function publicationPeer(source: Publisher, folder: string | null) {
  return folder ? join(folder, source === 'storage' ? 'identifiers' : 'histories') : undefined;
}

/** A peer is the other directory in a parent/child pair of publications.
 * Each release retains its own daily slot and lease. Always
 * reserve under the parent folder lock first to prevent concurrent requests.
 * Both CLI and server keep their original reservation directories. */
export async function runDaily<T extends { date: string; added: number }>(folder: string, options: DailyOptions,
  capture: (read: typeof fetch, now: () => number, guard: (db: DatabaseSync) => void) => Promise<T>,
  peer?: string, channel?: Publisher | 'identifiers' | 'histories') {
  const { now = Date.now, request = fetch, signal } = options;
  const token = randomUUID();
  signal?.throwIfAborted();
  const lock = peer && peer < folder ? peer : folder;
  const reserved = exclusive(lock, db => {
    const at = now();
    if (peer) {
      const status = dailyStatus(folder, at, peer);
      if (status.retryAfter || status.publisherBusyUntil) return false;
    }
    return lock === folder ? reserveDay(db, at, token) : reserveDownload(folder, at, token);
  });
  if (!reserved) {
    return { status: 'skipped' as const, reason: 'Already attempted, leased or cooling down' };
  }
  const guard = (db: DatabaseSync) => {
    signal?.throwIfAborted();
    requireLease(db, token, now());
  };
  let cached = false;
  const read: typeof fetch = async (url, init) => {
    exclusive(folder, guard);
    // A late HTTP error from an expired worker still sets a binding host delay.
    if (dailyStatus(folder, now(), peer).retryAfter) throw new Error('Publisher cooling down');
    const active = signal && init?.signal ? AbortSignal.any([signal, init.signal]) : signal ?? init?.signal;
    const response = await publicationRequest(channel ?? '', url, { ...init, signal: active }, request, now);
    const at = now();
    const delay = retryAfterMs(response.headers.get('retry-after'), at);
    if (delay && response.status >= 400) {
      // Persist immediately, even if body processing or shutdown interrupts the attempt.
      exclusive(folder, db => db.prepare('UPDATE daily_attempt SET retryAfter=max(retryAfter,?)')
        .run(Math.min(8_640_000_000_000_000, at + Math.ceil(delay))));
    }
    if (!String(url).endsWith('/robots.txt') && cachedResponse(response.headers)) cached = true;
    return response;
  };
  try {
    const result = await capture(read, now, guard);
    const state = cached ? 'cached' : 'checked';
    exclusive(folder, db => finishDay(db, token, now(), state, result.date, result.added));
    return { ...result, status: state } as const;
  } catch (error) {
    try { exclusive(folder, db => finishDay(db, token, now(), signal?.aborted ? 'interrupted' : 'failed')); }
    catch { /* An expired lease is reported as interrupted and cannot replace a newer result. */ }
    throw error;
  }
}
