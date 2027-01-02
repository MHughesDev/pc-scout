import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { chmodSync, closeSync, constants, copyFileSync, fsyncSync, lstatSync, mkdirSync,
  linkSync, mkdtempSync, openSync, readFileSync, readdirSync, readSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { selection, type Plan } from '../market/acquire.js';
import { loadWeeks } from '../market/refresh.mjs';
import { loadCatalog } from '../market/catalog/store.js';
import { loadStorage } from '../market/storage/store.js';
import { identifiers } from '../market/storage/identifiers.js';
import { loadHistories } from '../market/histories/store.js';
import { recover } from '../inventory/archive.js';
import { approvedRelease, inspectBlocks } from '../inventory/archive-audit.js';
import { backupInventory, inspect } from '../inventory/backup.js';
import { seal } from '../inventory/archive-guard.js';
import { INVENTORY_SCHEMA_VERSION } from '../inventory/database.js';

type Channel = Plan['sources'][number];
const reservations: Record<Channel, string> = {
  weekly: '.market-writer.sqlite', catalog: 'catalog/.catalog.sqlite',
  histories: 'catalog/histories/.catalog.sqlite', storage: 'storage/.catalog.sqlite',
  identifiers: 'storage/identifiers/.catalog.sqlite',
};

export interface BackupInput {
  database: string;
  market: string;
  channels: Channel[];
  /** Existing independently witnessed object store, required only for enrolled inventories. */
  archive?: string;
  writersStopped: true;
  privateBackupApproved: true;
}

function ensure(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error('Backup held: ' + reason);
}

function privateDir(path: string) {
  ensure(isAbsolute(path) && dirname(path) !== path && resolve(path) === path && realpathSync(path) === path &&
    !/^[\\/]{2}/.test(path), 'use a canonical local directory');
  const st = lstatSync(path);
  ensure(st.isDirectory() && process.getuid && st.uid === process.getuid() && (st.mode & 0o077) === 0,
    'cannot verify private directory');
}

function separate(paths: string[]) {
  for (const [i, a] of paths.entries()) for (const b of paths.slice(i + 1)) {
    ensure(a !== b && !a.startsWith(b + sep) && !b.startsWith(a + sep), 'overlapping roots');
  }
}

function regular(path: string) {
  const file = lstatSync(path);
  ensure(file.isFile() && file.nlink === 1 && realpathSync(path) === path, 'expected unlinked regular file');
  return file;
}

function reservationState(db: DatabaseSync, channel: Channel) {
  ensure(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok' &&
    !db.prepare('PRAGMA foreign_key_check').get(), 'reservation integrity');
  if (channel === 'weekly') {
    const state = db.prepare('SELECT * FROM automatic_market WHERE id=1').get();
    const pause = db.prepare('SELECT retryAfter FROM weekly_publisher WHERE id=1').get()?.retryAfter ?? 0;
    ensure(state && ['waiting','updated','current','failed','interrupted'].includes(String(state.state)) &&
      Number.isSafeInteger(state.next) && Number(state.next) >= 0 && Number.isSafeInteger(pause) &&
      Number(pause) >= 0, 'weekly writer or invalid pause');
    return { state, pause };
  }
  const day = db.prepare('SELECT day FROM daily WHERE id=1').get()?.day;
  const state = db.prepare('SELECT * FROM daily_attempt WHERE id=1').get();
  ensure(state && state.token === null && state.leasedUntil === 0 &&
    ['checked','cached','failed','interrupted'].includes(String(state.state)) &&
    Number.isSafeInteger(state.attempted) && new Date(Number(state.attempted)).toISOString().slice(0,10) === day &&
    Number.isSafeInteger(state.retryAfter) && Number(state.retryAfter) >= 0, 'daily lease or unknown reservation');
  return { day, state };
}

function lockFile(path: string, held: DatabaseSync[]) {
  regular(path);
  for (const suffix of ['-journal', '-shm', '-wal']) {
    ensure(!lstatSync(path + suffix, { throwIfNoEntry: false }), 'stop writers and reconcile sidecars');
  }
  const db = new DatabaseSync(path);
  held.push(db);
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
  return db;
}

/** Acquire all local write fences together, never while doing network I/O. */
export function withDrainedStores<T>(input: BackupInput, work: (inventory: DatabaseSync,
  stores: Map<Channel, DatabaseSync>) => T): T {
  ensure(input.privateBackupApproved === true && input.writersStopped === true, 'approval and drain required');
  const plan = selection(['--status=' + input.channels.join(',')]);
  ensure(plan, 'explicit channels required');
  const roots = [dirname(input.database), input.market];
  if (input.archive) roots.push(input.archive);
  for (const path of roots) privateDir(path);
  if (process.env.PC_SCOUT_ARCHIVE_WITNESS) {
    regular(process.env.PC_SCOUT_ARCHIVE_WITNESS);
    roots.push(process.env.PC_SCOUT_ARCHIVE_WITNESS);
  }
  separate(roots);
  const budget = process.env.PC_SCOUT_BUDGET_DB;
  if (budget) separate([realpathSync(budget), input.database, input.market, ...(input.archive ? [input.archive] : [])]);
  const held: DatabaseSync[] = [];
  try {
    const inventory = lockFile(input.database, held);
    ensure(inspect(inventory).schemaVersion === INVENTORY_SCHEMA_VERSION &&
      !inventory.prepare("SELECT 1 FROM saved_searches WHERE token IS NOT NULL OR status='running'").get(),
    'saved worker or unsupported inventory');
    ensure(!!seal(inventory) === !!input.archive && !!input.archive === !!process.env.PC_SCOUT_ARCHIVE_WITNESS,
      'inconsistent archive enrollment');
    const stores = new Map<Channel, DatabaseSync>();
    for (const channel of plan.sources) {
      const db = lockFile(join(input.market, reservations[channel]), held);
      reservationState(db, channel);
      stores.set(channel, db);
    }
    return work(inventory, stores);
  } finally {
    for (const db of held.reverse()) db.close();
  }
}

const allowed: Record<Channel, [string, RegExp]> = {
  weekly: ['', /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])\.json$/],
  catalog: ['catalog', /^\d{4}-\d\d-\d\d\.json$/],
  histories: ['catalog/histories', /^observations\.json$/],
  storage: ['storage', /^snapshots\.json$/],
  identifiers: ['storage', /^ids-\d{4}-\d\d-\d\d\.json$/],
};
const exclusions = ['witness', 'shared request authority', 'other channels', 'unknown files',
  'working files', 'credentials', 'supervisor state', 'external stores'];

function marketNames(root: string, channels: Channel[]) {
  const names: string[] = [];
  for (const channel of channels) {
    const [dir, match] = allowed[channel];
    const folder = join(root, dir);
    ensure(realpathSync(folder) === folder && lstatSync(folder).isDirectory(), 'market directory');
    for (const name of readdirSync(folder)) if (match.test(name)) names.push(dir ? dir + '/' + name : name);
  }
  return names.sort();
}

function validateMarket(root: string, channels: Channel[]) {
  const names = marketNames(root, channels);
  if (channels.includes('weekly')) {
    const result = loadWeeks(root);
    ensure(!result.ignored && !result.retention.omitted, 'unvalidated weeks');
  }
  if (channels.includes('catalog')) {
    const result = loadCatalog(join(root, 'catalog'));
    ensure(!result.ignored && !result.omitted, 'unvalidated days');
  }
  if (channels.includes('histories')) loadHistories(root);
  if (channels.includes('storage') || channels.includes('identifiers')) {
    const folder = join(root, 'storage');
    const data = loadStorage(folder);
    for (const name of names) if (name.startsWith('storage/ids-')) {
      const day = name.slice(12, 22);
      ensure(day !== '2027-01-01' && identifiers(folder, day, data.rows.filter(row => row.date === day)),
        'unknown or conflicting seller evidence');
    }
  }
  return names;
}

type FileEntry = { name: string; bytes: number; sha256: string };

function fingerprint(path: string, name: string): FileEntry {
  const before = regular(path);
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let bytes = 0;
    for (let n; (n = readSync(fd, buffer, 0, buffer.length, null));) {
      bytes += n;
      ensure(bytes <= before.size, 'growing input');
      hash.update(buffer.subarray(0, n));
    }
    const after = regular(path);
    ensure(before.ino === after.ino && before.dev === after.dev && before.ctimeMs === after.ctimeMs &&
      bytes === before.size && bytes === after.size, 'source changed');
    return { name, bytes, sha256: hash.digest('hex') };
  } finally { closeSync(fd); }
}

function sync(path: string) {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function copy(source: string, root: string, name: string) {
  const file = join(root, name);
  const original = fingerprint(source, name);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  copyFileSync(source, file, constants.COPYFILE_EXCL);
  chmodSync(file, 0o600);
  sync(file);
  sync(dirname(file));
  ensure(isDeepStrictEqual(original, fingerprint(file, name)), 'copy mismatch');
  return original;
}

function sqlRead<T>(path: string, fn: (db: DatabaseSync) => T) {
  regular(path);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return fn(db);
  } finally { db.close(); }
}

function evidence(db: DatabaseSync) {
  const hash = (sql: string) => {
    const sum = createHash('sha256');
    for (const row of db.prepare(sql).iterate()) sum.update(JSON.stringify(row) + '\n');
    return sum.digest('hex');
  };
  return {
    totals: inspect(db), lastRun: db.prepare('SELECT max(finished_ms) AS at FROM runs').get()!.at,
    runs: hash('SELECT id FROM runs ORDER BY id'),
    consent: hash('SELECT id,revision,enabled FROM saved_searches ORDER BY id'),
    requests: hash('SELECT * FROM scheduled_requests ORDER BY sent_ms,provider'),
    cooldowns: hash('SELECT * FROM scheduled_cooldowns ORDER BY provider'),
  };
}

function reserveTarget(target: string, roots: string[]) {
  privateDir(dirname(target));
  ensure(resolve(target) === target, 'canonical target required');
  for (const key of ['PC_SCOUT_ARCHIVE_WITNESS', 'PC_SCOUT_BUDGET_DB']) {
    if (process.env[key]) separate([target, realpathSync(process.env[key]!)]);
  }
  separate([target, ...roots]);
  mkdirSync(target, { mode: 0o700 });
}

// A set is incomplete until the final receipt and detached digest exist.
// Unfinished directories are left isolated for explicit operator review.
function snapshotSet(input: BackupInput, target: string, inventory: DatabaseSync,
  stores: Map<Channel, DatabaseSync>, beforeSeal?: () => void) {
  reserveTarget(target, [dirname(input.database), input.market, ...(input.archive ? [input.archive] : [])]);
  const channels = [...stores.keys()];
  const files: FileEntry[] = [];
  const records = evidence(inventory);
  const ledger = join(target, 'inventory.sqlite');
  backupInventory(input.database, ledger);
  ensure(isDeepStrictEqual(records, sqlRead(ledger, evidence)), 'inventory mismatch');
  const names = marketNames(input.market, channels);
  for (const file of names) files.push(copy(join(input.market, file), target, 'market/' + file));
  for (const [channel, db] of stores) {
    const name = 'market/' + reservations[channel];
    const path = join(target, name);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const source = join(input.market, reservations[channel]);
    const reader = new DatabaseSync(source, { readOnly: true });
    try { reader.prepare('VACUUM INTO ?').run(path); } finally { reader.close(); }
    chmodSync(path, 0o600);
    sync(path);
    sync(dirname(path));
    ensure(isDeepStrictEqual(reservationState(db, channel), sqlRead(path, d => reservationState(d, channel))),
      'scheduler mismatch');
    files.push(fingerprint(path, name));
  }
  ensure(isDeepStrictEqual(names, validateMarket(join(target, 'market'), channels)), 'missing release');
  let approved: string | null = null;
  if (input.archive) {
    const release = approvedRelease(input.archive);
    const { reached, report } = inspectBlocks(input.archive, release);
    ensure(!report.invalidBlocks && !report.missingBlocks && !report.lengthFailures, 'damaged archive');
    // A matching row count alone cannot prove current consent or current prices.
    const member = release.manifest.files[0]!;
    const fd = openSync(ledger, 'r');
    try {
      const bytes = Buffer.alloc(1024 * 1024);
      let size = 0;
      for (const block of member.blocks) {
        const n = readSync(fd, bytes, 0, bytes.length, null);
        ensure(createHash('sha256').update(bytes.subarray(0, n)).digest('hex') === block,
          'publish current inventory first');
        size += n;
      }
      ensure(size === member.bytes && size === regular(ledger).size, 'inventory length');
    } finally { closeSync(fd); }
    for (const entry of release.manifest.files) {
      if (entry.path.startsWith('downloads/')) ensure(names.includes(entry.path.slice(10)), 'unapproved download');
    }
    for (const name of reached) files.push(copy(join(input.archive, name), target, 'objects/' + name));
    approved = release.state.latest;
    rmSync(ledger);
  } else files.push(fingerprint(ledger, 'inventory.sqlite'));
  beforeSeal?.();
  ensure(isDeepStrictEqual(names, marketNames(input.market, channels)), 'changed publication list');
  for (const file of names) {
    const name = 'market/' + file;
    ensure(isDeepStrictEqual(files.find(f => f.name === name), fingerprint(join(input.market, file), name)),
      'changed publication');
  }
  if (input.archive) ensure(approvedRelease(input.archive).state.latest === approved, 'authority changed');
  const receipt = { version: 1, captured: Date.now(), approved, channels, records, files, exclusions };
  const raw = JSON.stringify(receipt);
  ensure(Buffer.byteLength(raw) <= 32 * 1024 * 1024, 'set receipt too large');
  writeFileSync(join(target, 'set.json'), raw, { mode: 0o600, flag: 'wx', flush: true });
  sync(target);
  sync(dirname(target));
  return { digest: createHash('sha256').update(raw).digest('hex'), captured: receipt.captured,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0), files: files.length, channels, exclusions };
}

export async function backupSet(input: BackupInput, target: string, beforeSeal?: () => void) {
  const { withSupervisorsStopped } = await import('./supervisor.js');
  const roots = [dirname(input.database), input.market];
  for (const root of roots) privateDir(root);
  ensure(input.writersStopped === true && input.privateBackupApproved === true, 'drain and approval required');
  return withSupervisorsStopped(roots, async () =>
    withDrainedStores(input, (db, stores) => snapshotSet(input, target, db, stores, beforeSeal)));
}

type Receipt = { version: 1; captured: number; approved: string | null; channels: Channel[];
  records: ReturnType<typeof evidence>; files: FileEntry[] };

function checkSet(source: string, digest: string) {
  privateDir(source);
  const receipt = join(source, 'set.json');
  ensure(regular(receipt).size <= 32 * 1024 * 1024, 'oversize receipt');
  const bytes = readFileSync(receipt);
  ensure(createHash('sha256').update(bytes).digest('hex') === digest, 'untrusted set receipt');
  const info: Receipt = JSON.parse(bytes.toString('utf8'));
  ensure(info.version === 1 && Number.isSafeInteger(info.captured) && info.captured <= Date.now() &&
    selection(['--status=' + info.channels.join(',')]), 'unsupported receipt');
  const names = new Set<string>();
  for (const file of info.files) {
    ensure(!names.has(file.name) && typeof file.name === 'string' &&
      /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(file.name) &&
      file.name.split('/').every(part => part !== '.' && part !== '..'), 'invalid file path');
    names.add(file.name);
    ensure(isDeepStrictEqual(file, fingerprint(join(source, file.name), file.name)), 'set file mismatch');
  }
  for (const channel of info.channels) ensure(names.has('market/' + reservations[channel]), 'missing reservation');
  if (info.approved) {
    const store = join(source, 'objects');
    const release = approvedRelease(store);
    ensure(release.state.latest === info.approved, 'stale witnessed set');
    const { reached, report } = inspectBlocks(store, release);
    ensure(!report.invalidBlocks && !report.missingBlocks && !report.lengthFailures &&
      [...reached].every(name => names.has('objects/' + name)), 'invalid witnessed set');
  } else ensure(!process.env.PC_SCOUT_ARCHIVE_WITNESS && names.has('inventory.sqlite'), 'wrong enrollment');
  return info;
}

/** Recovery is always isolated and paused. No credential, permission or
 * remaining quota can be inferred from an old backup. */
export function restoreSet(source: string, target: string, digest: string) {
  const start = performance.now();
  ensure(process.env.PC_SCOUT_MODE !== 'live' && process.env.PC_SCOUT_SCHEDULED !== '1' &&
    !Object.entries(process.env).some(([k, v]) => /^PC_SCOUT_.*_AUTO$/.test(k) && v === '1'),
  'disable collection first');
  const info = checkSet(source, digest);
  reserveTarget(target, [source]);
  const market = join(target, 'market');
  for (const { name, sha256 } of info.files) if (name.startsWith('market/')) {
    ensure(copy(join(source, name), target, name).sha256 === sha256, 'market changed');
  }
  validateMarket(market, info.channels);
  for (const channel of info.channels) sqlRead(join(market, reservations[channel]), db => reservationState(db, channel));
  const staging = mkdtempSync(join(target, '.held-'));
  try {
    const work = join(staging, 'release');
    const path = join(work, 'inventory.sqlite');
    if (info.approved) recover(join(source, 'objects'), work);
    else {
      ensure(copy(join(source, 'inventory.sqlite'), work, 'inventory.sqlite').sha256 ===
        info.files.find(f => f.name === 'inventory.sqlite')?.sha256, 'inventory changed');
    }
    const db = new DatabaseSync(path);
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
      ensure(!!seal(db) === !!info.approved && isDeepStrictEqual(evidence(db), info.records),
        'inventory evidence mismatch');
      db.exec(`UPDATE saved_searches SET enabled=0, next_ms=NULL, token=NULL, lease_ms=NULL,
        status='paused', window_ms=NULL, revision=revision+1 WHERE enabled=1; COMMIT`);
      const after = evidence(db);
      ensure(!db.prepare('SELECT 1 FROM saved_searches WHERE enabled=1').get() &&
        after.runs === info.records.runs && after.requests === info.records.requests &&
        after.cooldowns === info.records.cooldowns, 'pause did not preserve accounting');
    } finally { db.close(); }
    if (info.approved) ensure(approvedRelease(join(source, 'objects')).state.latest === info.approved,
      'changed authority');
    sync(path);
    const saved = join(target, 'saved');
    mkdirSync(saved, { mode: 0o700 });
    linkSync(path, join(saved, 'inventory.sqlite'));
    sync(saved);
    sync(target);
    return { decision: 'hold' as const, collectionEnabled: false, channels: info.channels,
      latestRun: info.records.lastRun, captured: info.captured, elapsedMs: performance.now() - start,
      bytes: info.files.reduce((n, file) => n + file.bytes, 0), matchedBeforePause: true };
  } finally { rmSync(staging, { force: true, recursive: true }); }
}
