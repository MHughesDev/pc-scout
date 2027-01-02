// Private, offline inspection only. Do not call authority(): it opens a
// writable connection and takes an IMMEDIATE transaction for publication.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { readManifest } from './archive.js';

const blockSize = 1024 * 1024;
const maxManifest = 16 * blockSize;
const hash = /^[0-9a-f]{64}$/;
function requireAudit(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or unavailable archive evidence');
}

function witnessState(store: string) {
  const path = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  requireAudit(path && isAbsolute(path) && isAbsolute(store) && lstatSync(store).isDirectory());
  const rel = relative(realpathSync(store), realpathSync(path));
  requireAudit(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel));
  const file = lstatSync(path, { bigint: true });
  requireAudit(file.isFile() && file.nlink === 1n);
  // A WAL reader can create sidecars even with readOnly. Only the standalone
  // rollback-journal witness produced by enrollment is eligible.
  for (const suffix of ['-journal', '-wal', '-shm']) {
    requireAudit(!lstatSync(path + suffix, { throwIfNoEntry: false }));
  }
  const fd = openSync(path, 'r');
  try {
    const mode = Buffer.alloc(2);
    requireAudit(readSync(fd, mode, 0, 2, 18) === 2 && mode[0] === 1 && mode[1] === 1);
  } finally { closeSync(fd); }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY');
    requireAudit(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok');
    requireAudit(db.prepare("SELECT type FROM sqlite_schema WHERE name='authority'").get()?.type === 'table');
    const [row, extra] = db.prepare('SELECT lineage,epoch,latest FROM authority LIMIT 2').all();
    requireAudit(row && !extra && typeof row.lineage === 'string' && row.lineage.length === 36 &&
      typeof row.epoch === 'number' && Number.isSafeInteger(row.epoch) && row.epoch >= 0 &&
      typeof row.latest === 'string' && hash.test(row.latest));
    return { lineage: row.lineage, epoch: row.epoch, latest: row.latest,
      ino: file.ino, dev: file.dev, changed: file.ctimeNs };
  } finally { db.close(); }
}

function unpackObject(store: string, id: string, max: number) {
  requireAudit(typeof id === 'string' && hash.test(id));
  const path = join(store, id + '.gz');
  const before = lstatSync(path);
  requireAudit(before.isFile() && before.nlink === 1 && before.size <= max + 65536);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const bytes = Buffer.alloc(before.size);
    for (let n = 0; n < bytes.length;) {
      const read = readSync(fd, bytes, n, bytes.length - n, n);
      requireAudit(read > 0);
      n += read;
    }
    const after = fstatSync(fd);
    requireAudit(before.ino === after.ino && before.dev === after.dev &&
      before.size === after.size && before.ctimeMs === after.ctimeMs);
    const plain = gunzipSync(bytes, { maxOutputLength: max });
    requireAudit(createHash('sha256').update(plain).digest('hex') === id);
    return { plain, stored: bytes.length };
  } finally { closeSync(fd); }
}

/** Internal evidence for offline tools. Do not print private object IDs. */
export function approvedRelease(store: string) {
  const state = witnessState(store);
  return releaseEvidence(store, state);
}

function releaseEvidence(store: string, state: ReturnType<typeof witnessState>) {
  const { plain, stored } = unpackObject(store, state.latest, maxManifest);
  // The archive parser verifies directory and page order. Require UTF-8
  // independently and keep v2 block lists lazy for large members.
  new TextDecoder('utf-8', { fatal: true }).decode(plain);
  const manifest = readManifest(store, state.latest, state);
  const snapshot = manifest.inventory;
  requireAudit(Number.isSafeInteger(snapshot?.schemaVersion) && snapshot.schemaVersion > 0 &&
    Number.isSafeInteger(snapshot.counts?.observations) &&
    Object.values(snapshot.counts).every(n => Number.isSafeInteger(n) && n >= 0));
  let logicalBytes = 0;
  for (const { bytes, blocks } of manifest.files) {
    if (manifest.version === 1) for (const id of blocks) requireAudit(typeof id === 'string' && hash.test(id));
    logicalBytes += bytes;
    requireAudit(Number.isSafeInteger(logicalBytes));
  }
  return { state, manifest, logicalBytes, manifestStoredBytes: stored };
}

/** An old or held manifest is evidence of ownership only. It cannot be selected
 * for recovery by this API, even if the deletion epoch has advanced. */
export function historicalReferences(store: string, id: string, current: ReturnType<typeof approvedRelease>) {
  const { plain } = unpackObject(store, id, maxManifest);
  const { lineage, epoch } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  requireAudit(lineage === current.state.lineage && Number.isSafeInteger(epoch) &&
    epoch >= 0 && epoch <= current.state.epoch);
  const release = releaseEvidence(store, { ...current.state, epoch, latest: id });
  const { reached, report } = inspectBlocks(store, release);
  requireAudit(!report.invalidBlocks && !report.missingBlocks && !report.lengthFailures);
  return reached;
}

const totals = () => ({ files: 0, bytes: 0 });
const empty = () => ({
  files: 0, pages: 0, pageStoredBytes: 0, logicalBytes: 0, manifestStoredBytes: 0, distinctBlockBytes: 0, references: 0,
  reachableBlocks: 0, sharedBlocks: 0, verifiedBlocks: 0, missingBlocks: 0, invalidBlocks: 0,
  lengthFailures: 0, unknown: totals(), incomplete: totals(), unreferenced: totals(),
  uncertainBytes: 0, unmeasuredEntries: 0,
});

function classify(store: string, reached: Set<string>, report: ReturnType<typeof empty>, trusted: boolean) {
  const dir = opendirSync(store);
  try {
    for (let item; (item = dir.readSync());) {
      const name = item.name;
      if (reached.has(name)) continue;
      const file = lstatSync(join(store, name));
      const regular = file.isFile() && file.nlink === 1;
      const group = /^(?:\.incomplete-|\.snapshot-)/.test(name) ? report.incomplete :
        trusted && regular && /^[0-9a-f]{64}\.gz$/.test(name) ? report.unreferenced : report.unknown;
      group.files++;
      if (!file.isFile()) { report.unmeasuredEntries++; continue; }
      group.bytes += file.size;
      report.uncertainBytes += file.size;
      requireAudit(Number.isSafeInteger(report.uncertainBytes));
    }
  } finally { dir.closeSync(); }
}

/** Internal details for retention review. Hold input paths private. */
export function inspectBlocks(store: string, release: ReturnType<typeof approvedRelease>) {
  const { state, manifest, logicalBytes, manifestStoredBytes } = release;
  const reached = new Set([state.latest + '.gz']);
  const lengths = new Map<string, number>();
  const shared = new Set<string>();
  const report = { ...empty(), logicalBytes, manifestStoredBytes, files: manifest.files.length };
  for (const id of manifest.pages) {
    const { stored } = unpackObject(store, id, blockSize);
    reached.add(id + '.gz');
    report.pages++;
    report.pageStoredBytes += stored;
  }
  // Keep the supplied iterator available to the backup verifier for its
  // independent byte comparison after this scan.
  const directory = manifest.version === 2 ? readManifest(store, state.latest, state) : manifest;
  for (const file of directory.files) {
    let size = 0, complete = true;
    for (const id of file.blocks) {
      report.references++;
      if (lengths.has(id)) shared.add(id);
      else {
        reached.add(id + '.gz');
        try {
          const { plain, stored } = unpackObject(store, id, blockSize);
          requireAudit(plain.length > 0);
          lengths.set(id, plain.length);
          report.distinctBlockBytes += stored;
          report.verifiedBlocks++;
        } catch {
          lengths.set(id, -1);
          const failed = lstatSync(join(store, id + '.gz'), { throwIfNoEntry: false });
          if (!failed) report.missingBlocks++;
          else {
            report.invalidBlocks++;
            if (failed.isFile()) report.uncertainBytes += failed.size;
            else report.unmeasuredEntries++;
          }
        }
      }
      const bytes = lengths.get(id)!;
      if (bytes < 0) complete = false;
      else size += bytes;
    }
    if (complete && size !== file.bytes) report.lengthFailures++;
  }
  report.reachableBlocks = lengths.size;
  report.sharedBlocks = shared.size;
  classify(store, reached, report, true);
  return { report, reached };
}

type Status = 'unavailable' | 'authority-changed' | 'store-changed' | 'damaged' | 'review' | 'verified';
function result(status: Status, report: ReturnType<typeof empty> | null = null) {
  return { status, reclamationAllowed: false, report };
}

export function auditArchive(store: string, beforeRecheck?: () => void) {
  try {
    const start = lstatSync(store, { bigint: true });
    const release = approvedRelease(store);
    const { report } = inspectBlocks(store, release);
    beforeRecheck?.();
    const end = lstatSync(store, { bigint: true });
    if (start.dev !== end.dev || start.ino !== end.ino || start.ctimeNs !== end.ctimeNs) {
      return result('store-changed');
    }
    try {
      if (!isDeepStrictEqual(release.state, witnessState(store))) return result('authority-changed');
    } catch { return result('authority-changed'); }
    if (report.invalidBlocks || report.missingBlocks || report.lengthFailures) return result('damaged', report);
    if (report.unknown.files || report.incomplete.files || report.unreferenced.files) return result('review', report);
    return result('verified', report);
  } catch { return result('unavailable'); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const outcome = process.argv.length === 3 ? auditArchive(process.argv[2]!) : result('unavailable');
  console.log(JSON.stringify(outcome));
  process.exitCode = outcome.status === 'verified' ? 0 : outcome.status === 'review' ? 1 : 2;
}
