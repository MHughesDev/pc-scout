import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { cachedResponse, retryAfterMs } from '@pc-scout/providers';
import { publicationRequest } from '@pc-scout/providers/wire-budget';
import { exclusive } from '../../market/catalog/store.js';
import { finishDay, requireLease, reserveDay } from '../../market/daily-state.js';
import { download, rateKey, sha, validate, variantKey, type Edition } from './release.js';

const bundled = new URL('./edition.json.br', import.meta.url);
const digest = '7ff2222814df2190e89923c4549f40cb448e8f1b88eee8b76158c71fa02c1d7f';
const packedLimit = 2_000_000;

export function unpack(bytes: Uint8Array, checksum: string): Edition {
  if (bytes.length > packedLimit || sha(bytes) !== checksum) throw Error('Invalid GPU publication digest');
  const data = brotliDecompressSync(bytes, { maxOutputLength: 14_000_000 });
  const edition: Edition = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  validate(edition);
  return edition;
}

function latest(db?: DatabaseSync) {
  if (db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='gpu_editions'").get()) {
    const row = db.prepare('SELECT digest, packet FROM gpu_editions ORDER BY id DESC LIMIT 1').get();
    if (row) return unpack(row.packet as Uint8Array, String(row.digest));
  }
  const stat = lstatSync(bundled);
  if (!stat.isFile() || stat.size > packedLimit) throw Error('Invalid GPU bundle');
  return unpack(readFileSync(bundled), digest);
}

function file(folder: string) {
  if (!isAbsolute(folder)) throw Error('Use an absolute GPU archive directory');
  return join(folder, '.catalog.sqlite');
}

export function openEdition(folder?: string) {
  if (folder === undefined || !existsSync(file(folder))) return latest();
  const db = new DatabaseSync(file(folder), { readOnly: true });
  try { return latest(db); } finally { db.close(); }
}

function delta<T>(before: T[], after: T[], key: (r: T) => string) {
  const prior = new Map(before.map(r => [key(r), r]));
  let added = 0, revised = 0;
  for (const r of after) {
    const id = key(r);
    if (!prior.has(id)) added++;
    else if (!isDeepStrictEqual(prior.get(id), r)) revised++;
    prior.delete(id);
  }
  return { added, revised, droppedFromView: prior.size, unchanged: after.length - added - revised };
}

export function changes(previous: Edition, current: Edition) {
  return {
    variants: delta(previous.models.data, current.models.data, variantKey),
    rates: delta(previous.prices.data, current.prices.data, rateKey),
  };
}

// Persist the pair in one transaction with the final lease check. A changed
// file for the same publication date needs review and cannot rewrite history.
export function append(db: DatabaseSync, edition: Edition) {
  validate(edition);
  const previous = latest(db);
  for (const group of ['models', 'prices'] as const) {
    const a = previous[group], b = edition[group];
    if (b.header.date < a.header.date || (b.header.date === a.header.date && !isDeepStrictEqual(a, b))) {
      throw Error('Stale or conflicting GPU release');
    }
  }
  const diff = changes(previous, edition);
  if (previous.models.header.date === edition.models.header.date &&
      previous.prices.header.date === edition.prices.header.date) return { stored: false, ...diff };
  const bytes = brotliCompressSync(JSON.stringify(edition), { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
  const checksum = sha(bytes);
  unpack(bytes, checksum);
  db.exec('CREATE TABLE IF NOT EXISTS gpu_editions (id INTEGER PRIMARY KEY, digest TEXT UNIQUE, packet BLOB NOT NULL) STRICT');
  db.prepare('INSERT INTO gpu_editions(digest,packet) VALUES (?,?)').run(checksum, bytes);
  return { stored: true, ...diff };
}

interface Options { request?: typeof fetch; now?: () => number; signal?: AbortSignal; wait?: () => Promise<void> }

export async function refresh(folder: string, options: Options = {}) {
  file(folder);
  const { request = fetch, now = Date.now } = options;
  const limit = AbortSignal.timeout(90_000);
  const signal = options.signal ? AbortSignal.any([limit, options.signal]) : limit;
  signal.throwIfAborted();
  const token = randomUUID();
  if (!exclusive(folder, db => reserveDay(db, now(), token))) {
    return { status: 'deferred', requests: 0 } as const;
  }
  let requests = 0, cached = false;
  const guarded: typeof fetch = async (url, init) => {
    signal.throwIfAborted();
    exclusive(folder, db => requireLease(db, token, now()));
    const response = await publicationRequest('gpu-cloud', url, init, request, now);
    requests++;
    const at = now();
    const retry = retryAfterMs(response.headers.get('retry-after'), at);
    if (retry) {
      exclusive(folder, db => db.prepare('UPDATE daily_attempt SET retryAfter=max(retryAfter,?)')
        .run(Math.min(8_640_000_000_000_000, at + Math.ceil(retry))));
      void response.body?.cancel().catch(() => {});
      throw Error('Publisher cooling down');
    }
    if (!String(url).endsWith('/robots.txt') && cachedResponse(response.headers)) cached = true;
    return response;
  };
  try {
    const edition = await download(guarded, signal, now, options.wait);
    const status = cached ? 'cached' : 'checked';
    const date = edition.prices.header.date;
    return exclusive(folder, db => {
      signal.throwIfAborted();
      requireLease(db, token, now());
      const delta = append(db, edition);
      signal.throwIfAborted();
      finishDay(db, token, now(), status, date, delta.rates.added);
      return { status, requests, date, ...delta };
    });
  } catch (error) {
    try { exclusive(folder, db => finishDay(db, token, now(), signal.aborted ? 'interrupted' : 'failed')); }
    catch { /* An expired lease cannot change a newer result. */ }
    throw error;
  }
}
