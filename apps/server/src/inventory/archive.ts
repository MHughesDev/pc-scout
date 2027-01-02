// Offline only. Keep the local deletion witness independent of the object
// store. A manifest is visible only after all referenced objects are durable.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync, gunzipSync } from 'node:zlib';
import { authority, enroll, requireCurrent } from './archive-guard.js';
import { backupInventory, inspect, type InventorySnapshot } from './backup.js';
import { INVENTORY_SCHEMA_VERSION, transaction } from './database.js';

const blockSize = 1024 * 1024;
const maxManifest = 16 * blockSize;
const maxFileBlocks = 150_000;
interface Limits { manifestBytes?: number; fileBlocks?: number }

function lowerLimit(value: number | undefined, max: number) {
  if (value === undefined) return max;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error('Invalid archive limit');
  return value;
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const bundle = fileURLToPath(new URL('../', import.meta.url));
type FileRecord = { path: string; bytes: number; blocks: string[] };
type Manifest = { version: 1; lineage: string; epoch: number; created: number;
  inventory: InventorySnapshot; files: FileRecord[] };

function regular(file: string, max = Number.MAX_SAFE_INTEGER) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > max) throw Error('Expected a bounded regular archive file');
  return stat;
}

function directory(path: string) {
  if (!isAbsolute(path) || !lstatSync(path).isDirectory()) throw Error('Expected an absolute local directory');
}
function sync(path: string) {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// An object key hashes the original bytes. Validate even reused objects so
// corruption cannot become part of a newly published release.
function get(store: string, id: string, max: number) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error('Invalid object ID');
  const path = join(store, id + '.gz');
  regular(path, max + 65536);
  const bytes = gunzipSync(readFileSync(path), { maxOutputLength: max });
  if (digest(bytes) !== id) throw Error('Archive checksum mismatch');
  return bytes;
}

function put(store: string, bytes: Buffer, max: number) {
  const id = digest(bytes);
  const file = join(store, id + '.gz');
  if (existsSync(file)) { get(store, id, max); return id; }
  const temp = join(store, '.incomplete-' + randomUUID());
  try {
    writeFileSync(temp, gzipSync(bytes, { level: 4 }), { mode: 0o600, flag: 'wx', flush: true });
    linkSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
  return id;
}

function pack(store: string, file: string, path: string, limit: number): FileRecord {
  const before = regular(file);
  const fd = openSync(file, 'r');
  const blocks: string[] = [];
  const buffer = Buffer.alloc(blockSize);
  try {
    let size = 0, n = 0;
    while ((n = readSync(fd, buffer, 0, blockSize, null))) {
      size += n;
      if (size > before.size || blocks.length >= limit) throw Error('Oversized or growing file');
      blocks.push(put(store, buffer.subarray(0, n), blockSize));
    }
    const after = regular(file);
    if (size !== before.size || after.ino !== before.ino || after.mtimeMs !== before.mtimeMs || size !== after.size) {
      throw Error('Archive input changed');
    }
    return { path, bytes: size, blocks };
  } finally { closeSync(fd); }
}

function publications(root: string, market?: string) {
  const files: [string,string][] = [];
  function collect(base: string, folder: string, prefix: string, pattern: RegExp, required = false) {
    const path = join(base, folder);
    if (!required && !existsSync(path)) return;
    directory(path);
    const names = readdirSync(path).filter(n => pattern.test(n)).sort();
    if (required && !names.length) throw Error('Empty publication directory');
    for (const n of names) files.push([join(path, n), [prefix, folder, n].filter(Boolean).join('/')]);
  }
  const dated = /^\d{4}-W\d{2}\.json$/;
  collect(root, 'market/data', 'published', dated, true);
  collect(root, 'market/data/context', 'published', dated);
  collect(root, 'market/regional', 'published', /^[a-z-]+\.json$/);
  collect(root, 'market/storage', 'published', /^(?:ids-)?[0-9-]+\.(?:gz\.b64|json)$/);
  collect(root, 'market/catalog', 'published', /^[0-9-]+\.csv$/);
  collect(root, 'energy/data', 'published', /^(?:manifest\.json|[a-z0-9-]+\.br)$/, true);
  for (const group of ['techapi','techfuel','pci','usb']) {
    collect(root, 'components/data/' + group, 'published', /^(?:manifest\.json|LICENSE\.(?:md|txt)|[0-9]+\.(?:jsonl|ids))$/);
  }
  collect(root, 'market/histories/data', 'published', /^(?:README\.md|(?:cpu|gpu|ram|hdd|ssd|minipc|oled)\.json)$/);
  collect(root, 'market/hddhunt', 'published', /^(?:index-data\.json|LICENSE\.md)$/);
  collect(root, 'energy/display-data', 'published', /^(?:manifest\.json|[0-9]+\.jsonl)$/);
  collect(root, 'storage-models/data', 'published', /^(?:manifest\.json|(?:HDD|SSD|NVMe)\.jsonl)$/);
  if (root === bundle) {
    const web = fileURLToPath(new URL('../../../web/src/data/', import.meta.url));
    collect(web, '', 'published/web', /^(?:bidprowl-statistics|blender-sample|gsa-archive|video-gpu)\.json$/);
  }
  if (market) {
    directory(market);
    collect(market, '', 'downloads', dated);
    collect(market, 'catalog', 'downloads', /^[0-9-]+\.json$/);
    collect(market, 'catalog/histories', 'downloads', /^observations\.json$/);
    collect(market, 'storage', 'downloads', /^(?:snapshots|ids-[0-9-]+)\.json$/);
  }
  return files;
}

function offline<T>(path: string, fn: (db: DatabaseSync) => T) {
  if (!isAbsolute(path)) throw Error('Use an absolute inventory path');
  regular(path);
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000');
    return transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get()!.user_version !== INVENTORY_SCHEMA_VERSION) throw Error('Upgrade first');
      return fn(db);
    });
  } finally { db.close(); }
}

export function enrollInventory(path: string) {
  offline(path, db => { inspect(db); enroll(db); });
}

export function publish(path: string, store: string, market?: string, source = bundle, limits: Limits = {}) {
  const blocks = lowerLimit(limits.fileBlocks, maxFileBlocks);
  const ceiling = lowerLimit(limits.manifestBytes, maxManifest);
  directory(store);
  directory(source);
  return offline(path, db => authority((witness, state) => {
    requireCurrent(db, state);
    const temp = mkdtempSync(join(store, '.snapshot-'));
    try {
      const snapshot = join(temp, 'inventory.sqlite');
      const inventory = backupInventory(path, snapshot);
      const files = [pack(store, snapshot, 'inventory.sqlite', blocks)];
      const sources = publications(source, market);
      for (const [file, name] of sources) files.push(pack(store, file, name, blocks));
      if (!isDeepStrictEqual(sources, publications(source, market))) throw Error('Publication list changed');
      const manifest: Manifest = { version: 1, lineage: state.lineage, epoch: state.epoch,
        created: Date.now(), inventory, files };
      const bytes = Buffer.from(JSON.stringify(manifest));
      if (bytes.length > ceiling) throw Error('Manifest exceeds budget');
      const id = put(store, bytes, maxManifest);
      sync(store);
      witness.prepare('UPDATE authority SET latest=?').run(id);
      return { id, inventory, files: files.length, bytes: files.reduce((n,f) => n + f.bytes, 0) };
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }));
}

function unpack(store: string, staging: string, entry: FileRecord) {
  if (typeof entry.path !== 'string' || !/^(?:inventory\.sqlite|(?:downloads|published)\/(?:[a-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*)$/.test(entry.path) ||
      !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !Array.isArray(entry.blocks)) throw Error('Invalid archive file');
  const file = join(staging, entry.path);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const fd = openSync(file, 'wx', 0o600);
  try {
    let size = 0;
    for (const id of entry.blocks) {
      const data = get(store, id, blockSize);
      size += data.length;
      if (size > entry.bytes) throw Error('Oversized archive member');
      writeFileSync(fd, data);
    }
    if (size !== entry.bytes) throw Error('Incomplete archive member');
    fsyncSync(fd);
  } finally { closeSync(fd); }
  return file;
}

/** Only the latest trusted manifest may be recovered. Never overwrite a
 * destination. A partial extraction cannot expose a usable inventory. */
export function recover(store: string, target: string) {
  directory(store);
  if (!isAbsolute(target) || !basename(target) || existsSync(target)) throw Error('Choose an unused recovery directory');
  return authority((_, state) => {
    if (!state.latest) throw Error('No current release after erasure or enrollment');
    const m: Manifest = JSON.parse(get(store, state.latest, maxManifest).toString('utf8'));
    if (m.version !== 1 || m.lineage !== state.lineage || m.epoch !== state.epoch ||
        m.files[0]?.path !== 'inventory.sqlite') throw Error('Invalid archive manifest');
    const staging = mkdtempSync(join(dirname(resolve(target)), '.recover-'));
    try {
      const inventory = unpack(store, staging, m.files[0]);
      const check = new DatabaseSync(inventory, { readOnly: true });
      try {
        check.exec('PRAGMA trusted_schema=OFF');
        requireCurrent(check, state);
        if (!isDeepStrictEqual(inspect(check), m.inventory)) throw Error('Archive totals disagree');
      } finally { check.close(); }
      for (const file of m.files.slice(1)) unpack(store, staging, file);
      mkdirSync(target, { mode: 0o700 });
      for (const file of [...m.files.slice(1), m.files[0]]) {
        const dest = join(target, file.path);
        mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
        linkSync(join(staging, file.path), dest);
        sync(dirname(dest));
      }
      sync(dirname(target));
      return { inventory: m.inventory, files: m.files.length, created: m.created };
    } finally { rmSync(staging, { recursive: true, force: true }); }
  });
}
