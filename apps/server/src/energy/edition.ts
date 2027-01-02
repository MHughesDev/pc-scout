import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { brotliCompressSync, constants } from 'node:zlib';
import { exclusive } from '../market/catalog/store.js';
import { finishDay, requireLease, reserveDay } from '../market/daily-state.js';
import { downloadEnergy } from './api.js';
import { check, decode, digest, ids, loadSnapshots, type RecordRow } from './snapshot.js';

type Edition = ReturnType<typeof loadSnapshots>;
type Options = Omit<Parameters<typeof downloadEnergy>[0], 'guard' | 'pause'>;

export function encode(table: Edition[number]) {
  const bytes = brotliCompressSync(JSON.stringify(table), { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
  const entry = { records: table.rows.length, sha256: digest(bytes) };
  decode(table.source.id, bytes, entry);
  return { id: table.source.id, bytes, entry };
}

function directory(path: string) {
  const stat = lstatSync(path);
  check(isAbsolute(path) && stat.isDirectory() && realpathSync(path) === resolve(path), 'edition directory');
  if (process.getuid) check(stat.uid === process.getuid() && !(stat.mode & 0o077), 'directory permissions');
}

export function readEdition(path: string, expected = basename(path)): Edition {
  directory(path);
  function file(name: string, limit: number) {
    const location = join(path, name);
    const stat = lstatSync(location);
    check(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit, 'edition file');
    return readFileSync(location);
  }
  const manifest = file('manifest.json', 8192);
  check(digest(manifest) === expected, 'edition checksum');
  const records = JSON.parse(manifest.toString());
  check(Object.keys(records).length === ids.length && ids.every(id => Object.hasOwn(records, id)), 'manifest');
  return ids.map(id => decode(id, file(id + '.br', 1_000_000), records[id]));
}

function byId(rows: RecordRow[]) {
  return new Map(rows.map(row => [row.pd_id, row]));
}

export function compareEnergy(prior: Edition, next: Edition) {
  const all = new Set<string>();
  return ids.map((id, index) => {
    const old = prior[index]!, table = next[index]!;
    check(old.source.id === id && table.source.id === id && old.source.updated <= table.source.updated, 'edition regression');
    const previous = byId(old.rows);
    let added = 0, changed = 0, cells = 0;
    for (const row of table.rows) {
      check(!all.has(row.pd_id), 'cross-table collision');
      all.add(row.pd_id);
      cells += Object.keys(row).length;
      if (!previous.has(row.pd_id)) added++;
      else if (!isDeepStrictEqual(previous.get(row.pd_id), row)) changed++;
      previous.delete(row.pd_id);
    }
    const removed = previous.size;
    const schemaChanged = !isDeepStrictEqual(old.fields, table.fields);
    check(old.source.updated !== table.source.updated || !(added || changed || removed || schemaChanged), 'edition conflict');
    return { id, updated: table.source.updated, rows: table.rows.length, cells,
      absent: table.rows.length * table.fields.length - cells, added, changed, removed, schemaChanged };
  });
}

// No mutable current directory. Switch the read-only service explicitly to
// the reviewed manifest digest. The prior selection remains usable throughout.
function stage(root: string, next: Edition, guard: () => void) {
  const blobs = next.map(encode);
  const manifest = Buffer.from(JSON.stringify(Object.fromEntries(blobs.map(b => [b.id, b.entry]))) + '\n');
  const edition = digest(manifest);
  const target = join(root, edition);
  const pending = mkdtempSync(join(root, '.pending-'));
  try {
    const options = { mode: 0o600, flag: 'wx', flush: true };
    for (const blob of blobs) writeFileSync(join(pending, blob.id + '.br'), blob.bytes, options);
    writeFileSync(join(pending, 'manifest.json'), manifest, options);
    readEdition(pending, edition);
    guard();
    if (!existsSync(target)) renameSync(pending, target);
    return edition;
  } finally { rmSync(pending, { recursive: true, force: true }); }
}

export async function collectEnergy(root: string, options: Options) {
  check(isAbsolute(root), 'root');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  directory(root);
  const state = join(root, '.catalog.sqlite');
  try {
    const stat = lstatSync(state);
    check(stat.isFile() && stat.nlink === 1, 'schedule file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const now = options.now ?? Date.now;
  const token = randomUUID();
  const day = new Date(now()).toISOString().slice(0, 10);
  const guard = () => {
    options.signal?.throwIfAborted();
    exclusive(root, db => requireLease(db, token, now()));
  };
  const pause = (until: number) => exclusive(root, db => {
    db.prepare('UPDATE daily_attempt SET retryAfter=max(retryAfter,?)').run(until);
  });
  options.signal?.throwIfAborted();
  const reservation = exclusive(root, db => {
    if (!reserveDay(db, now(), token)) return;
    db.exec('CREATE TABLE IF NOT EXISTS energy (id INTEGER PRIMARY KEY CHECK(id=1), edition TEXT NOT NULL) STRICT');
    const row = db.prepare('SELECT edition FROM energy WHERE id=1').get();
    return { latest: row ? String(row.edition) : null };
  });
  if (!reservation) return { status: 'deferred' } as const;
  try {
    const { latest } = reservation;
    check(latest === null || /^[0-9a-f]{64}$/.test(latest), 'edition pointer');
    const prior = latest ? readEdition(join(root, latest)) : loadSnapshots();
    const next = await downloadEnergy({ ...options, guard, pause });
    compareEnergy(prior, next);
    const replay = latest && next.every((table, i) => table.source.updated === prior[i]!.source.updated);
    const edition = replay ? latest : stage(root, next, guard);
    const reopened = readEdition(join(root, edition));
    const tables = compareEnergy(prior, reopened);
    const added = tables.reduce((total, table) => total + table.added, 0);
    exclusive(root, db => {
      options.signal?.throwIfAborted();
      finishDay(db, token, now(), 'checked', day, added);
      db.prepare('INSERT OR REPLACE INTO energy VALUES(1,?)').run(edition);
    });
    return { status: replay ? 'unchanged' : 'staged', edition, prior: latest ?? 'bundle', tables, added } as const;
  } catch (error) {
    try { exclusive(root, db => finishDay(db, token, now(), options.signal?.aborted ? 'interrupted' : 'failed')); }
    catch { /* Expired leases cannot update the next attempt. */ }
    throw error;
  }
}
