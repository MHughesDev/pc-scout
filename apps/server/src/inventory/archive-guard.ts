import { randomUUID } from 'node:crypto';
import { closeSync, lstatSync, openSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function seal(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='archive_seal'").get()) return;
  const row = db.prepare('SELECT lineage, epoch FROM archive_seal WHERE id=1').get();
  if (!row || typeof row.lineage !== 'string' || !Number.isSafeInteger(row.epoch)) throw Error('Invalid archive seal');
  return { lineage: row.lineage, epoch: Number(row.epoch) };
}

function location() {
  const path = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  if (!path || !isAbsolute(path)) throw Error('Set an independent absolute PC_SCOUT_ARCHIVE_WITNESS path');
  return path;
}

/** Only the operator can enroll an existing inventory. Never create an
 * authority from an archive or assume a missing witness is a new lineage. */
export function enroll(source: DatabaseSync) {
  const path = location();
  if (seal(source)) throw Error('Already enrolled');
  closeSync(openSync(path, 'wx', 0o600));
  const witness = new DatabaseSync(path);
  const id = randomUUID();
  try {
    witness.exec(`PRAGMA synchronous=FULL;
      CREATE TABLE authority(lineage TEXT PRIMARY KEY, epoch INTEGER NOT NULL, latest TEXT) STRICT`);
    witness.prepare('INSERT INTO authority VALUES(?,0,NULL)').run(id);
    source.exec(`CREATE TABLE archive_seal(id INTEGER PRIMARY KEY CHECK(id=1), lineage TEXT NOT NULL,
      epoch INTEGER NOT NULL CHECK(epoch>=0)) STRICT`);
    source.prepare('INSERT INTO archive_seal VALUES(1,?,0)').run(id);
  } finally { witness.close(); }
}

type Authority = { lineage: string; epoch: number; latest: string | null };

export function authority<T>(fn: (db: DatabaseSync, row: Authority) => T) {
  const path = location();
  if (!lstatSync(path).isFile()) throw Error('Expected a regular archive witness');
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
    const rows = db.prepare('SELECT lineage,epoch,latest FROM authority LIMIT 2').all();
    const row = rows[0];
    if (!row || rows.length !== 1 || typeof row.lineage !== 'string' || !Number.isSafeInteger(row.epoch) ||
        (row.latest !== null && typeof row.latest !== 'string')) throw Error('Invalid archive authority');
    const result = fn(db, { lineage: row.lineage, epoch: Number(row.epoch), latest: row.latest });
    db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

export function requireCurrent(db: DatabaseSync, row: Authority) {
  const link = seal(db);
  if (!link || link.lineage !== row.lineage || link.epoch !== row.epoch) throw Error('Older or unrelated archive epoch');
}

export function checkOpen(db: DatabaseSync) {
  if (seal(db) || process.env.PC_SCOUT_ARCHIVE_WITNESS) authority((_, state) => requireCurrent(db, state));
}

/** Called under an inventory write lock after the deletion succeeds but
 * before commit. An interrupted second commit can only block restoration.
 * Never auto-adopt the old epoch or repair from the backup itself. */
export function invalidateArchive(db: DatabaseSync) {
  if (!seal(db) && (!process.env.PC_SCOUT_ARCHIVE_WITNESS || !db.prepare('PRAGMA database_list').get()?.file)) return;
  authority((witness, row) => {
    requireCurrent(db, row);
    db.exec('UPDATE archive_seal SET epoch=epoch+1 WHERE id=1');
    witness.exec('UPDATE authority SET epoch=epoch+1, latest=NULL');
  });
}
