import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { selection, type Plan } from '../market/acquire.js';
import { inspect } from '../inventory/backup.js';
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
