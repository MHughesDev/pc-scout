import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { cachedResponse, retryAfterMs } from '@pc-scout/providers';
import { finishDay, requireLease } from './daily-state.js';
import { downloadCatalog } from './catalog/download.js';
import { catalogFolder, exclusive, installCatalog, reserveDownload } from './catalog/store.js';
import { downloadStorage } from './storage/release.js';
import { installStorage, storageFolder } from './storage/store.js';

export type Publisher = 'catalog' | 'storage';
export const publicationFolder = (source: Publisher, root?: string) =>
  source === 'catalog' ? catalogFolder(root) : storageFolder(root);

interface Options { root?: string; now?: () => number; request?: typeof fetch; signal?: AbortSignal }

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
export async function refreshDaily(source: Publisher, options: Options = {}) {
  const { now = Date.now, request = fetch, signal } = options;
  const folder = publicationFolder(source, options.root);
  const token = randomUUID();
  signal?.throwIfAborted();
  if (!reserveDownload(folder, now(), token)) {
    return { status: 'skipped' as const, reason: 'Already attempted, leased or cooling down' };
  }
  const guard = (db: DatabaseSync) => {
    signal?.throwIfAborted();
    requireLease(db, token, now());
  };
  let cached = false;
  const read: typeof fetch = async (url, init) => {
    exclusive(folder, guard);
    const active = signal && init?.signal ? AbortSignal.any([signal, init.signal]) : signal ?? init?.signal;
    const response = await request(url, { ...init, signal: active });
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
    const result = await receive(source, folder, read, now, guard);
    const state = cached ? 'cached' : 'checked';
    exclusive(folder, db => finishDay(db, token, now(), state, result.date, result.added));
    return { status: state, ...result };
  } catch (error) {
    try { exclusive(folder, db => finishDay(db, token, now(), signal?.aborted ? 'interrupted' : 'failed')); }
    catch { /* An expired lease is reported as interrupted and cannot replace a newer result. */ }
    throw error;
  }
}
