import { seal } from './archive-guard.js';
import { closeSync, fsyncSync, linkSync, lstatSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { inventoryExtensions } from './extensions.js';

export interface InventorySnapshot {
  schemaVersion: number;
  /** Observations include the full retained price history, not just current offers. */
  counts: Record<string, number>;
}

// Keep this list in migration order. A backup never migrates or reseeds its input.
const tablesByVersion = [
  ['runs', 'provider_runs', 'offers', 'observations'],
  ['products', 'product_keys', 'product_decisions'],
  ['hardware_releases', 'hardware_models', 'product_specifications'],
  ['provider_quality'],
  ['deletion_watermarks'],
  ['saved_searches', 'saved_sources', 'scheduled_requests', 'scheduled_cooldowns'],
  [], // offers_latest and the current title projection add no tables.
  ['alert_rules', 'alert_watch', 'alert_events'],
  ['seller_scopes', 'http_outcomes', 'collection_events', 'daily_storage'],
  [], // Current title index uses existing columns.
  ['trend_products', 'trend_hours', 'trend_progress'],
];

export function inspect(db: DatabaseSync): InventorySnapshot {
  const schemaVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > tablesByVersion.length) {
    throw new Error('Unsupported inventory schema version');
  }
  if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
    throw new Error('Inventory integrity check failed');
  }
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Inventory foreign key check failed');
  const counts: Record<string, number> = {};
  const required = tablesByVersion.slice(0, schemaVersion).flat();
  for (const table of [...required, ...inventoryExtensions(db, 'all')]) {
    // Only names from the fixed list above enter SQL.
    counts[table] = Number(db.prepare('SELECT count(*) AS n FROM main.' + table).get()!.n);
  }
  return { schemaVersion, counts };
}

function localFile(file: string) {
  if (!file.trim() || /^(?:file:|:memory:$)/i.test(file) || /-(?:wal|shm|journal)$/i.test(file)) {
    throw new Error('Expected a local database filename, not a SQLite sidecar or URI');
  }
  return resolve(file);
}

function requireStandalone(path: string) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (lstatSync(path + suffix, { throwIfNoEntry: false })) throw new Error('SQLite sidecar exists');
  }
}

function requireUnused(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false })) throw new Error('Destination already exists');
  requireStandalone(path);
}

function readOnly<T>(path: string, operation: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 1000');
    return operation(db);
  } finally {
    db.close();
  }
}

function snapshot(input: string, output: string, restoring: boolean): InventorySnapshot {
  const source = localFile(input);
  const destination = localFile(output);
  if (!lstatSync(source).isFile()) throw new Error('Expected a regular inventory database');
  if (restoring) requireStandalone(source);
  requireUnused(destination);

  // A private same-filesystem workspace keeps incomplete copies invisible at the target.
  const directory = mkdtempSync(join(dirname(destination), '.pc-scout-'));
  const staged = join(directory, 'snapshot.sqlite');
  try {
    closeSync(openSync(staged, 'wx', 0o600));
    const before = readOnly(source, (db) => {
      // SQLite reads committed frames from WAL. Copying the main file alone could lose them.
      const version = db.prepare('PRAGMA data_version');
      const start = version.get()!.data_version;
      if (restoring && (seal(db) || process.env.PC_SCOUT_ARCHIVE_WITNESS)) {
        throw Error('Use guarded archive recovery for enrolled inventories');
      }
      const report = inspect(db);
      db.prepare('VACUUM INTO ?').run(staged);
      if (version.get()!.data_version !== start) throw new Error('Inventory changed during snapshot. Stop writers and retry.');
      return report;
    });
    const after = readOnly(staged, inspect);
    requireStandalone(staged);
    if (!isDeepStrictEqual(before, after)) throw new Error('Inventory snapshot counts differ');
    const fd = openSync(staged, 'r+');
    try { fsyncSync(fd); } finally { closeSync(fd); }

    // Never rename over an existing file. linkSync fails atomically if another
    // process claimed the destination after either of the existence checks.
    requireUnused(destination);
    linkSync(staged, destination);
    if (process.platform !== 'win32') {
      const parent = openSync(dirname(destination), 'r');
      try { fsyncSync(parent); } finally { closeSync(parent); }
    }
    return after;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Stop writers first. Back up committed SQLite state before destructive maintenance. */
export function backupInventory(source: string, destination: string): InventorySnapshot {
  return snapshot(source, destination, false);
}

/** Restore a trusted, standalone backup to an unused filename. Never swap an active database. */
export function restoreInventory(snapshotFile: string, destination: string): InventorySnapshot {
  return snapshot(snapshotFile, destination, true);
}
