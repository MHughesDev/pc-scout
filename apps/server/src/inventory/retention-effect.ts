// Compare two quiescent private copies. Reading a file or opening a dashboard
// must never run maintenance, create SQLite sidecars or advance an archive.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect } from './backup.js';

const kinds = ['correction', 'compaction', 'removal'] as const;
type Kind = typeof kinds[number];
const fields = ['modifiedMs', 'bytes', 'reusable', 'products', 'offers', 'observations', 'decisions', 'corrections'] as const;
type Sample = Record<typeof fields[number], number>;

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Unavailable retention evidence');
}

function privateFile(file: string) {
  check(isAbsolute(file) && process.getuid && realpathSync.native(file) === file);
  const owner = BigInt(process.getuid());
  const parent = lstatSync(dirname(file), { bigint: true });
  const info = lstatSync(file, { bigint: true });
  check(parent.uid === owner && !(parent.mode & 0o077n) && info.uid === owner &&
    !(info.mode & 0o077n) && info.nlink === 1n && info.isFile());
  return info;
}

function standalone(file: string) {
  const info = privateFile(file);
  check(!/-(wal|shm|journal)$/.test(file));
  for (const suffix of ['-wal', '-shm', '-journal']) check(!lstatSync(file + suffix, { throwIfNoEntry: false }));
  return info;
}

function read(file: string) {
  const info = standalone(file);
  const db = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='archive_seal'").get());
    const { counts, schemaVersion } = inspect(db);
    // Equal run sets exclude intervening collection without exporting IDs.
    const hash = createHash('sha256');
    for (const run of db.prepare('SELECT id,started_ms,finished_ms FROM runs ORDER BY id').iterate())
      hash.update(JSON.stringify(run) + '\n');
    const row = db.prepare(`SELECT page_size*freelist_count AS reusable,
      (SELECT count(*) FROM product_decisions WHERE reason IN ('operator_removed','operator_linked')) corrections
      FROM pragma_page_size,pragma_freelist_count`).get()!;
    const after = standalone(file);
    check(after.dev === info.dev && after.ino === info.ino && after.ctimeNs === info.ctimeNs);
    return { schemaVersion, runs: hash.digest('hex'), sample: {
      modifiedMs: Number(info.mtimeMs), bytes: Number(info.size), reusable: Number(row.reusable),
      products: counts.products!, offers: counts.offers!, observations: counts.observations!,
      decisions: counts.product_decisions!, corrections: Number(row.corrections),
    } };
  } finally { db.close(); }
}

function validate(value: unknown) {
  const report = value as { format: number; operation: Kind; before: Sample; after: Sample };
  check(report?.format === 1 && kinds.includes(report.operation));
  const clean = (sample: Sample) => {
    const safe = {} as Sample;
    for (const name of fields) {
      check(Number.isSafeInteger(sample[name]) && sample[name] >= 0);
      safe[name] = sample[name];
    }
    check(safe.modifiedMs <= 8.64e15 && safe.bytes > 0 && safe.reusable <= safe.bytes && safe.corrections <= safe.decisions);
    return safe;
  };
  const before = clean(report.before), after = clean(report.after);
  check(after.modifiedMs >= before.modifiedMs);
  if (report.operation === 'correction') check(after.corrections > before.corrections &&
    after.observations === before.observations && after.offers === before.offers);
  if (report.operation === 'compaction') check(after.observations < before.observations && after.offers === before.offers);
  if (report.operation === 'removal') check(after.observations < before.observations && after.offers < before.offers);
  return { format: 1, operation: report.operation, before, after };
}

export function compareRetention(operation: string, first: string, second: string) {
  check(kinds.includes(operation as Kind) && first !== second);
  const a = read(first), b = read(second);
  check(a.schemaVersion === b.schemaVersion && a.runs === b.runs);
  return validate({ format: 1, operation, before: a.sample, after: b.sample });
}

// Only this allowlist reaches the browser. Paths and arbitrary JSON keys never cross.
export function readRetentionReport(path?: string) {
  if (!path) return null;
  try {
    check(privateFile(path).size <= 8192n);
    return validate(JSON.parse(readFileSync(path, 'utf8')));
  } catch { return null; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 5);
    console.log(JSON.stringify(compareRetention(process.argv[2]!, process.argv[3]!, process.argv[4]!)));
  } catch {
    console.error('Retention comparison unavailable. Check private, standalone snapshots and operation.');
    process.exitCode = 2;
  }
}
