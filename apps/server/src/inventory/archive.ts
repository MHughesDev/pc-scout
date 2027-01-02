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
const maxPageBlocks = 8192;
interface Limits { manifestBytes?: number; fileBlocks?: number }
interface PagedLimits { manifestBytes?: number; pageBytes?: number; pageBlocks?: number }

function lowerLimit(value: number | undefined, max: number) {
  if (value === undefined) return max;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error('Invalid archive limit');
  return value;
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const bundle = fileURLToPath(new URL('../', import.meta.url));
type PagedRecord = { path: string; bytes: number; pages: string[] };
type Page = { version: 2; file: number; part: number; blocks: string[] };
type PagedManifest = Omit<Manifest, 'version' | 'files'> & { version: 2; files: PagedRecord[] };
type ArchiveFile = { path: string; bytes: number; blocks: Iterable<string> };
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
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw Error('Invalid object ID');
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

function pack(store: string, file: string, path: string, limit: number, paging?:
  { file: number; pageBytes: number; remaining: number }): FileRecord | PagedRecord {
  const before = regular(file);
  const fd = openSync(file, 'r');
  const blocks: string[] = [], pages: string[] = [];
  function flushPage() {
    if (!paging || !blocks.length) return;
    const page: Page = { version: 2, file: paging.file, part: pages.length, blocks };
    const encoded = Buffer.from(JSON.stringify(page));
    if (encoded.length > paging.pageBytes || --paging.remaining < 0) throw Error('Archive page exceeds budget');
    pages.push(put(store, encoded, blockSize));
    blocks.length = 0;
  }
  const buffer = Buffer.alloc(blockSize);
  try {
    let size = 0, n = 0;
    while ((n = readSync(fd, buffer, 0, blockSize, null))) {
      size += n;
      if (size > before.size || blocks.length >= limit) throw Error('Oversized or growing file');
      blocks.push(put(store, buffer.subarray(0, n), blockSize));
      if (paging && blocks.length === limit) flushPage();
    }
    const after = regular(file);
    if (size !== before.size || after.ino !== before.ino || after.mtimeMs !== before.mtimeMs || size !== after.size) {
      throw Error('Archive input changed');
    }
    if (!paging) return { path, bytes: size, blocks };
    flushPage();
    return { path, bytes: size, pages };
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

function* pageKeys(store: string, ids: string[], file: number) {
  for (const [part, id] of ids.entries()) {
    const page: Page = JSON.parse(get(store, id, blockSize).toString('utf8'));
    if (page.version !== 2 || page.file !== file || page.part !== part ||
        !Array.isArray(page.blocks) || !page.blocks.length || page.blocks.length > maxPageBlocks ||
        Object.keys(page).some(k => !['version','file','part','blocks'].includes(k))) {
      throw Error('Invalid archive page');
    }
    for (const key of page.blocks) {
      if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw Error('Invalid page block ID');
      yield key;
    }
  }
}

const validPath = /^(?:inventory\.sqlite|(?:downloads|published)\/(?:[a-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*)$/;

/** Internal reader. Never choose a manifest independently of the witness.
 * Block iterators consume one decoded page at a time. */
export function readManifest(store: string, id: string, state: { lineage: string; epoch: number }) {
  const root: Manifest | PagedManifest = JSON.parse(get(store, id, maxManifest).toString('utf8'));
  if ((root.version !== 1 && root.version !== 2) || root.lineage !== state.lineage || root.epoch !== state.epoch ||
      !Number.isSafeInteger(root.created) || root.created <= 0 || !Array.isArray(root.files) ||
      root.files[0]?.path !== 'inventory.sqlite' || !(root.files[0].bytes > 0)) throw Error('Invalid archive manifest');
  const paths = new Set<string>(), dirs = new Set<string>(), pages = new Set<string>();
  const files: ArchiveFile[] = [];
  for (const [index, entry] of root.files.entries()) {
    const { path, bytes } = entry;
    if (typeof path !== 'string' || path.length > 4096 || !validPath.test(path) ||
        !Number.isSafeInteger(bytes) || bytes < 0) throw Error('Invalid archive member');
    const name = path.toLowerCase();
    if (paths.has(name) || dirs.has(name)) throw Error('Duplicate archive member');
    paths.add(name);
    for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) {
      const dir = name.slice(0, i);
      if (paths.has(dir)) throw Error('Conflicting archive members');
      dirs.add(dir);
    }
    if (root.version === 1) {
      if (!('blocks' in entry) || !Array.isArray(entry.blocks) || entry.blocks.length > maxFileBlocks ||
          (bytes === 0 ? entry.blocks.length : !entry.blocks.length || entry.blocks.length > bytes ||
          bytes > entry.blocks.length * blockSize)) throw Error('Invalid v1 block list');
      files.push(entry);
    } else {
      if (!('pages' in entry) || 'blocks' in entry || !Array.isArray(entry.pages) ||
          (bytes === 0 ? entry.pages.length : !entry.pages.length || entry.pages.length > bytes ||
          bytes > entry.pages.length * maxPageBlocks * blockSize)) throw Error('Invalid page list');
      for (const page of entry.pages) {
        if (typeof page !== 'string' || !/^[0-9a-f]{64}$/.test(page) || pages.has(page) || page === id) {
          throw Error('Duplicate or invalid archive page');
        }
        pages.add(page);
      }
      files.push({ path, bytes, blocks: pageKeys(store, entry.pages, index) });
    }
  }
  return { ...root, files, pages: [...pages] };
}

export function publish(path: string, store: string, market?: string, source = bundle, limits: Limits = {}) {
  return publishVersion(path, store, market, source, 1, lowerLimit(limits.fileBlocks, maxFileBlocks),
    lowerLimit(limits.manifestBytes, maxManifest), blockSize);
}

export function publishPaged(path: string, store: string, market?: string, source = bundle, limits: PagedLimits = {}) {
  return publishVersion(path, store, market, source, 2, lowerLimit(limits.pageBlocks, maxPageBlocks),
    lowerLimit(limits.manifestBytes, maxManifest), lowerLimit(limits.pageBytes, blockSize));
}

function publishVersion(path: string, store: string, market: string | undefined, source: string,
  version: 1 | 2, blocks: number, ceiling: number, pageBytes: number) {
  directory(store);
  directory(source);
  return offline(path, db => authority((witness, state) => {
    requireCurrent(db, state);
    const temp = mkdtempSync(join(store, '.snapshot-'));
    try {
      const snapshot = join(temp, 'inventory.sqlite');
      const inventory = backupInventory(path, snapshot);
      const sources = publications(source, market);
      const jobs: [string, string][] = [[snapshot, 'inventory.sqlite'], ...sources];
      const paging = version === 2 ? { file: 0, pageBytes, remaining: Math.floor(ceiling / 67) } : undefined;
      const files = jobs.map(([file, name], index) => {
        if (paging) paging.file = index;
        return pack(store, file, name, blocks, paging);
      });
      if (!isDeepStrictEqual(sources, publications(source, market))) throw Error('Publication list changed');
      const manifest = { version, lineage: state.lineage, epoch: state.epoch,
        created: Date.now(), inventory, files };
      const bytes = Buffer.from(JSON.stringify(manifest));
      if (bytes.length > ceiling) throw Error('Manifest exceeds budget');
      const id = put(store, bytes, maxManifest);
      // Read back the on-disk root, every page, and all referenced blocks
      // before the independent witness can select this generation.
      const parsed = readManifest(store, id, state);
      for (const file of parsed.files) {
        let size = 0;
        for (const key of file.blocks) {
          size += get(store, key, blockSize).length;
          if (size > file.bytes) throw Error('Archive member exceeds length');
        }
        if (size !== file.bytes) throw Error('Incomplete archive member');
      }
      sync(store);
      witness.prepare('UPDATE authority SET latest=?').run(id);
      return { id, inventory, version, pages: parsed.pages.length, files: files.length, bytes: files.reduce((n,f) => n + f.bytes, 0) };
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
