// Private, offline inspection only. Do not call authority(): it opens a
// writable connection and takes an IMMEDIATE transaction for publication.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import type { InventorySnapshot } from './backup.js';

const blockSize = 1024 * 1024;
const maxManifest = 16 * blockSize;
const hash = /^[0-9a-f]{64}$/;
type FileRecord = { path: string; bytes: number; blocks: string[] };
type Manifest = { version: 1; lineage: string; epoch: number; created: number;
  inventory: InventorySnapshot; files: FileRecord[] };

function requireAudit(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or unavailable archive evidence');
}

function witnessState(store: string) {
  const path = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  requireAudit(path && isAbsolute(path) && isAbsolute(store) && lstatSync(store).isDirectory());
  const rel = relative(realpathSync(store), realpathSync(path));
  requireAudit(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel));
  const file = lstatSync(path, { bigint: true });
  requireAudit(file.isFile() && file.nlink === 1n);
  // A WAL reader can create sidecars even with readOnly. Only the standalone
  // rollback-journal witness produced by enrollment is eligible.
  for (const suffix of ['-journal', '-wal', '-shm']) {
    requireAudit(!lstatSync(path + suffix, { throwIfNoEntry: false }));
  }
  const fd = openSync(path, 'r');
  try {
    const mode = Buffer.alloc(2);
    requireAudit(readSync(fd, mode, 0, 2, 18) === 2 && mode[0] === 1 && mode[1] === 1);
  } finally { closeSync(fd); }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY');
    requireAudit(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok');
    requireAudit(db.prepare("SELECT type FROM sqlite_schema WHERE name='authority'").get()?.type === 'table');
    const [row, extra] = db.prepare('SELECT lineage,epoch,latest FROM authority LIMIT 2').all();
    requireAudit(row && !extra && typeof row.lineage === 'string' && row.lineage.length === 36 &&
      typeof row.epoch === 'number' && Number.isSafeInteger(row.epoch) && row.epoch >= 0 &&
      typeof row.latest === 'string' && hash.test(row.latest));
    return { lineage: row.lineage, epoch: row.epoch, latest: row.latest,
      ino: file.ino, dev: file.dev, changed: file.ctimeNs };
  } finally { db.close(); }
}

function unpackObject(store: string, id: string, max: number) {
  requireAudit(typeof id === 'string' && hash.test(id));
  const path = join(store, id + '.gz');
  const before = lstatSync(path);
  requireAudit(before.isFile() && before.nlink === 1 && before.size <= max + 65536);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const bytes = Buffer.alloc(before.size);
    for (let n = 0; n < bytes.length;) {
      const read = readSync(fd, bytes, n, bytes.length - n, n);
      requireAudit(read > 0);
      n += read;
    }
    const after = fstatSync(fd);
    requireAudit(before.ino === after.ino && before.dev === after.dev &&
      before.size === after.size && before.ctimeMs === after.ctimeMs);
    const plain = gunzipSync(bytes, { maxOutputLength: max });
    requireAudit(createHash('sha256').update(plain).digest('hex') === id);
    return { plain, stored: bytes.length };
  } finally { closeSync(fd); }
}

/** Internal evidence for offline tools. Do not print private object IDs. */
export function approvedRelease(store: string) {
  const state = witnessState(store);
  const { plain, stored } = unpackObject(store, state.latest, maxManifest);
  const manifest: Manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  const snapshot = manifest.inventory;
  requireAudit(manifest.version === 1 && manifest.lineage === state.lineage && manifest.epoch === state.epoch &&
    Number.isSafeInteger(manifest.created) && manifest.created > 0 && Array.isArray(manifest.files) &&
    manifest.files[0]?.path === 'inventory.sqlite' && manifest.files[0].bytes > 0 &&
    Number.isSafeInteger(snapshot?.schemaVersion) && snapshot.schemaVersion > 0 &&
    Number.isSafeInteger(snapshot.counts?.observations) &&
    Object.values(snapshot.counts).every(n => Number.isSafeInteger(n) && n >= 0));
  const paths = new Set<string>();
  const directories = new Set<string>();
  let logicalBytes = 0;
  for (const { path, blocks, bytes } of manifest.files) {
    requireAudit(typeof path === 'string' && path.length <= 4096 &&
      /^(?:inventory\.sqlite|(?:downloads|published)\/(?:[a-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*)$/.test(path) &&
      Number.isSafeInteger(bytes) && bytes >= 0 && Array.isArray(blocks) && blocks.length <= 150000 &&
      blocks.every(id => typeof id === 'string' && hash.test(id)) &&
      (bytes === 0 ? !blocks.length : blocks.length <= bytes && bytes <= blocks.length * blockSize));
    const key = path.toLowerCase();
    requireAudit(!paths.has(key) && !directories.has(key));
    paths.add(key);
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      requireAudit(!paths.has(key.slice(0, i)));
      directories.add(key.slice(0, i));
    }
    logicalBytes += bytes;
    requireAudit(Number.isSafeInteger(logicalBytes));
  }
  return { state, manifest, logicalBytes, manifestStoredBytes: stored };
}
