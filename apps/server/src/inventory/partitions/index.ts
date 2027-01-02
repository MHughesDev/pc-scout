import { createHash } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { checkOpen, seal } from '../archive-guard.js';

const day = 86_400_000;
const maxDocument = 2 ** 20;
type Part = { period: number; bytes: number; rows: number; hash: string };
type Manifest = { version: 1; through: number; revision: string; parts: Part[] };
function requireEvidence(value: unknown): asserts value {
  if (!value) throw Error('Incomplete history or changed source. Rebuild on a new private path.');
}
function privateDir(path: string) {
  const st = lstatSync(path);
  requireEvidence(isAbsolute(path) && realpathSync(path) === path && st.isDirectory() &&
    process.getuid && st.uid === process.getuid() && !(st.mode & 0o077));
}
function digest(file: string) {
  const st = lstatSync(file);
  requireEvidence(st.isFile() && st.nlink === 1);
  const hash = createHash('sha256');
  const fd = openSync(file, 'r');
  const block = Buffer.alloc(65536);
  try {
    for (let n; (n = readSync(fd, block)) > 0;) hash.update(block.subarray(0, n));
  } finally { closeSync(fd); }
  return hash.digest('hex');
}

// Observations are immutable. Every append changes the count or high ID.
// Maintenance also reserves removed IDs. Never rely on connection-local
// data_version across a reopen. Only an active, authoritative ledger may read.
function revision(db: DatabaseSync) {
  const rows = db.prepare('SELECT count(*) n,max(id) high FROM observations').get();
  const watermark = db.prepare('SELECT entity, high_id FROM deletion_watermarks ORDER BY entity').all();
  return createHash('sha256').update(JSON.stringify([rows, watermark, seal(db)])).digest('hex');
}

function stable<T>(db: DatabaseSync, read: () => T): T {
  checkOpen(db);
  const version = () => db.prepare('PRAGMA data_version').get()?.data_version;
  const initial = version();
  db.exec('BEGIN');
  try {
    const answer = read();
    db.exec('COMMIT');
    checkOpen(db);
    requireEvidence(version() === initial);
    return answer;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// UTC day files avoid overlap at calendar boundaries. Use a new directory on
// every rebuild. Publication is the final rename, never an in-place patch.
export function exportPeriods(db: DatabaseSync, root: string, through: number, now = Date.now()) {
  requireEvidence(Number.isSafeInteger(through) && through > 0 && through % day === 0 && through <= now);
  privateDir(dirname(root));
  mkdirSync(root, { mode: 0o700 });
  const manifest = stable(db, () => {
    const result: Manifest = { version: 1, through, revision: revision(db), parts: [] };
    const periods = db.prepare('SELECT DISTINCT observed_ms / 86400000 d FROM observations WHERE observed_ms < ? ORDER BY d DESC LIMIT 4097').all(through);
    requireEvidence(periods.length <= 4096);
    for (const { d } of periods) {
      const period = Number(d);
      requireEvidence(Number.isSafeInteger(period) && period >= 0);
      const file = join(root, period + '.sqlite');
      const out = new DatabaseSync(file);
      let rows = 0;
      try {
        out.exec(`PRAGMA cache_size=-2048; BEGIN IMMEDIATE;
          CREATE TABLE history(id INTEGER PRIMARY KEY, offer INTEGER, at INTEGER, run TEXT, document BLOB) STRICT;
          CREATE INDEX timeline ON history(offer, at DESC, id DESC)`);
        const put = out.prepare('INSERT INTO history VALUES(?,?,?,?,?)');
        for (const row of db.prepare(`SELECT id, offer_id, observed_ms, run_id, snapshot FROM observations
          WHERE observed_ms>=? AND observed_ms<? ORDER BY observed_ms,id`).iterate(period * day, (period + 1) * day)) {
          const document = Buffer.from(String(row.snapshot));
          requireEvidence(document.length <= maxDocument);
          put.run(row.id!, row.offer_id!, row.observed_ms!, row.run_id!, gzipSync(document));
          rows++;
        }
        out.exec('COMMIT');
        requireEvidence(out.prepare('PRAGMA quick_check').get()?.quick_check === 'ok');
      } finally { out.close(); }
      result.parts.push({ period, bytes: lstatSync(file).size, rows, hash: digest(file) });
    }
    return result;
  });
  const temp = join(root, '.pending');
  writeFileSync(temp, JSON.stringify(manifest), { mode: 0o600, flag: 'wx' });
  const receipt = digest(temp);
  renameSync(temp, join(root, 'manifest.json'));
  return { receipt, parts: manifest.parts };
}
