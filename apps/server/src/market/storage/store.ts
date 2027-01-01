import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { directory } from '../refresh.mjs';
import { exclusive } from '../catalog/store.js';
import { bundledStorage, limit, parseStorage, type Snapshot } from './release.js';

export const storageFolder = (root = directory()) => join(root, 'storage');
const file = 'snapshots.json';
type Release = { meta: Snapshot; bytes: Uint8Array };

// The publisher delivers the entire series in one file. A refresh must retain
// every prior row and cannot introduce more evidence for an already sealed day.
function assertAppend(previous: Release, next: Release) {
  if (next.meta.digest === previous.meta.digest && next.meta.through === previous.meta.through) return;
  const bytes = Buffer.from(next.bytes);
  const prefix = bytes.subarray(0, previous.bytes.length);
  const suffix = bytes.subarray(previous.bytes.length).toString('utf8').trimEnd().split(/\r?\n/);
  if (next.meta.through <= previous.meta.through || previous.bytes.at(-1) !== 10 ||
      !prefix.equals(previous.bytes) || suffix.some(line => line.slice(0, 10) <= previous.meta.through)) {
    throw new Error('Conflicting or obsolete storage publication');
  }
}

function current(folder: string | null): Release {
  const bundle = bundledStorage();
  if (!folder) return bundle;
  const path = join(folder, file);
  const status = lstatSync(path, { throwIfNoEntry: false });
  if (!status) return bundle;
  if (!status.isFile() || status.size > 2 * limit) throw new Error('Invalid storage archive');
  const { meta, payload } = JSON.parse(readFileSync(path, 'utf8'));
  const bytes = gunzipSync(Buffer.from(payload, 'base64'), { maxOutputLength: limit });
  const release = { meta, bytes };
  assertAppend(bundle, release);
  return release;
}

export function loadStorage(folder: string | null) {
  const { bytes, meta } = current(folder);
  return parseStorage(bytes, meta);
}

export function installStorage(next: Release, folder = storageFolder(), guard?: (db: DatabaseSync) => void) {
  const parsed = parseStorage(next.bytes, next.meta);
  const payload = gzipSync(next.bytes).toString('base64');
  return exclusive(folder, db => {
    guard?.(db);
    const prior = current(folder);
    const previous = parseStorage(prior.bytes, prior.meta);
    assertAppend(prior, next);
    if (previous.meta.digest === next.meta.digest) return 0;
    const stage = join(folder, '.pending-' + randomUUID());
    try {
      writeFileSync(stage, JSON.stringify({ meta: next.meta, payload }), { flag: 'wx', flush: true, mode: 0o600 });
      renameSync(stage, join(folder, file));
    } finally { rmSync(stage, { force: true }); }
    return parsed.rows.length - previous.rows.length;
  });
}
