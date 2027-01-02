import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { requireCurrent, seal } from '../../inventory/archive-guard.js';
import { INVENTORY_SCHEMA_VERSION } from '../../inventory/database.js';
import { inventoryExtensions } from '../../inventory/extensions.js';

function readOnly<T>(path: string, read: (db: DatabaseSync) => T): T {
  if (!isAbsolute(path) || /-(?:wal|shm|journal)$/i.test(path) || !lstatSync(path).isFile()) {
    throw Error('Expected an existing regular database');
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=1000; BEGIN');
    return read(db);
  } finally { db.close(); }
}

/** Never construct a Ledger or ValuationInputs. Both install schema on open. */
export function withInventory<T>(path: string, read: (db: DatabaseSync, extensions: string[]) => T): T {
  try {
    return readOnly(path, db => {
      const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
      if (!(version >= 1 && version <= INVENTORY_SCHEMA_VERSION)) throw Error();
      db.prepare('SELECT o.id, s.observed_ms FROM offers o JOIN observations s ON o.id=s.offer_id LIMIT 0').get();
      const witness = process.env.PC_SCOUT_ARCHIVE_WITNESS;
      if (seal(db) || witness) {
        if (!witness) throw Error();
        readOnly(witness, authority => {
          const rows = authority.prepare('SELECT lineage, epoch, latest FROM authority LIMIT 2').all();
          const row = rows[0];
          if (rows.length !== 1 || !row || typeof row.lineage !== 'string' ||
              !Number.isSafeInteger(row.epoch) || !(row.latest === null || typeof row.latest === 'string')) throw Error();
          requireCurrent(db, { lineage: row.lineage, epoch: Number(row.epoch), latest: row.latest });
        });
      }
      return read(db, inventoryExtensions(db, 'all'));
    });
  } catch {
    // File names, connection details and raw SQLite errors must stay private.
    throw Error('Settlement audit unavailable. Check inventory, schema and archive witness.');
  }
}
