import { lstatSync, statfsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { requireCurrent, seal } from './archive-guard.js';
import { inspect } from './backup.js';
import { INVENTORY_SCHEMA_VERSION, inventoryVersion } from './database.js';
import { inventoryExtensions } from './extensions.js';

// Read-only SQLite opens of WAL databases can create -shm and -wal. Only use
// immutable mode after excluding sidecars, on an offline, standalone input.
function standalone<T>(file: string, read: (db: DatabaseSync, bytes: number) => T) {
  if (!isAbsolute(file) || /-(wal|shm|journal)$/i.test(file)) throw Error('Expected an absolute standalone file');
  const check = () => {
    const info = lstatSync(file, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n) throw Error('Expected a private regular file');
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (lstatSync(file + suffix, { throwIfNoEntry: false })) throw Error('Stop writers and reconcile SQLite sidecars');
    }
    return info;
  };
  const before = check();
  const db = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    const result = read(db, Number(before.size));
    const after = check();
    if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs ||
        before.size !== after.size) throw Error('File changed during inspection');
    return result;
  } finally { db.close(); }
}

/** Estimate headroom on the inventory volume, never move a witness or install an extension. */
export function planMigration(file: string, reserveBytes: number, witness = process.env.PC_SCOUT_ARCHIVE_WITNESS) {
  if (!Number.isSafeInteger(reserveBytes) || reserveBytes < 1) throw Error('Invalid free space reserve');
  return standalone(file, (db, bytes) => {
    const from = inventoryVersion(db);
    if (!from && db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) throw Error('Unversioned populated database');
    const enrolled = !!seal(db);
    if (enrolled !== !!witness) throw Error('Archive witness required only for enrolled inventory');
    const volume = statfsSync(file, { bigint: true });
    const available = volume.bavail * volume.bsize;
    // Local snapshot + rollback/rebuild copy + WAL and index scratch.
    const workspace = BigInt(bytes) * 4n + 16n * 1024n * 1024n;
    const required = workspace + BigInt(reserveBytes);
    if (required > available) throw Error('Insufficient migration space');
    const counts = from ? inspect(db).counts : {};
    const extensions = inventoryExtensions(db, 'all');
    if (witness) standalone(witness, authority => {
      const rows = authority.prepare('SELECT lineage,epoch FROM authority LIMIT 2').all();
      const row = rows[0];
      if (rows.length !== 1 || !row || typeof row.lineage !== 'string' || !Number.isSafeInteger(row.epoch))
        throw Error('Invalid archive authority');
      requireCurrent(db, { lineage: row.lineage, epoch: Number(row.epoch), latest: null });
    });
    return {
      from, to: INVENTORY_SCHEMA_VERSION, enrolled, counts, extensions, bytes,
      pending: Array.from({ length: INVENTORY_SCHEMA_VERSION - from }, (_, i) => from + i + 1),
      availableBytes: available.toString(), requiredFreeBytes: required.toString(), reserveBytes,
    };
  });
}
