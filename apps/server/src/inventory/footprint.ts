import { readRetentionReport } from './retention-effect.js';
import { lstatSync, opendirSync, realpathSync, statfsSync, type BigIntStats } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export type StorageRoots = { archives?: string; publications?: string; backups?: string };
const day = 86_400_000;
const count = (n: bigint) => n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
const stat = (path: string) => lstatSync(path, { bigint: true });
const unknown = (state: 'unavailable' | 'unconfigured' | 'limit' | 'memory') =>
  ({ state, bytes: null, allocated: null, files: null, links: null, skipped: null });

function privateDirectory(root: string) {
  if (!isAbsolute(root) || resolve(root) !== root || dirname(root) === root || !process.getuid) return false;
  const info = stat(root);
  return info.isDirectory() && info.uid === BigInt(process.getuid()) &&
    (info.mode & 0o077n) === 0n && realpathSync.native(root) === root;
}

/** Dedicated local directories only. Follow no symbolic links or cross-device
 * mounts. A failed or truncated walk cannot turn into an observed zero. */
export function diskSamples(file: string, roots: StorageRoots, maxEntries = 20_000) {
  const seen = new Set<string>();
  let budget = maxEntries;
  let available: number | null = null;
  const id = (s: BigIntStats) => s.dev + '/' + s.ino;
  const area = (path: string | undefined, directory: boolean, optional = false) => {
    if (!file) return unknown('memory');
    if (!path) return unknown('unconfigured');
    const local = new Set<string>();
    let bytes = 0n, allocated = 0n, links = 0, skipped = 0;
    const add = (s: BigIntStats) => {
      if (!s.isFile() || s.ino === 0n) throw Error('Unsupported file');
      const key = id(s);
      if (seen.has(key) || local.has(key)) { links++; return; }
      local.add(key);
      bytes += s.size;
      allocated += s.blocks * 512n;
    };
    const walk = (dir: string, device: bigint, depth = 0) => {
      if (depth > 12 || !privateDirectory(dir)) throw Error('Unavailable directory');
      const handle = opendirSync(dir);
      try {
        for (let item; (item = handle.readSync());) {
          if (--budget < 0) throw Error('Limit');
          const child = join(dir, item.name);
          const info = stat(child);
          if (info.dev !== device || info.isSymbolicLink()) skipped++;
          else if (info.isDirectory()) walk(child, device, depth + 1);
          else if (info.isFile()) add(info);
          else skipped++;
        }
      } finally { handle.closeSync(); }
    };
    try {
      if (directory) walk(path, stat(path).dev);
      else {
        if (!privateDirectory(dirname(path))) return unknown('unavailable');
        const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
        if (!info && !optional) return unknown('unavailable');
        if (info) add(info);
      }
      for (const key of local) seen.add(key);
      return { state: 'measured' as const, bytes: count(bytes), allocated: count(allocated),
        files: local.size, links, skipped };
    } catch { return unknown(budget < 0 ? 'limit' : 'unavailable'); }
  };
  const database = area(file, false);
  if (database.state === 'measured') {
    try {
      const volume = statfsSync(file, { bigint: true });
      available = count(volume.bavail * volume.bsize);
    } catch { /* File sizes can still be measured without volume statistics. */ }
  }
  const wal = database.state === 'measured' ? area(file + '-wal', false, true) : unknown(database.state);
  const shared = database.state === 'measured' ? area(file + '-shm', false, true) : unknown(database.state);
  // A hard-linked file is charged to the first complete class only.
  const classes = { database, wal, shared, archives: area(roots.archives, true),
    publications: area(roots.publications, true), backups: area(roots.backups, true) };
  return { classes, available };
}

export function storageSeries(db: DatabaseSync, now: number) {
  const last = Math.floor(now / day);
  const first = last - 364;
  const samples = db.prepare(`SELECT utc_day AS d, sampled_ms AS ms, bytes FROM daily_storage
    WHERE utc_day BETWEEN ? AND ? AND sampled_ms<=? ORDER BY utc_day`).all(first, last, now);
  const days: (number | null)[] = Array(365).fill(null);
  for (const row of samples) {
    const bytes = Number(row.bytes);
    if (Math.floor(Number(row.ms) / day) === row.d && Number.isSafeInteger(bytes) && bytes > 0)
      days[Number(row.d) - first] = bytes;
  }
  return { firstMs: first * day, days };
}

export function footprint(db: DatabaseSync, now: number, env = process.env) {
  const file = db.prepare("SELECT file FROM pragma_database_list WHERE name='main'").get()?.file;
  const series = storageSeries(db, now);
  const sampledMs = Date.now();
  const disk = diskSamples(typeof file === 'string' ? file : '', {
    archives: env.PC_SCOUT_ARCHIVE_DIR, backups: env.PC_SCOUT_BACKUP_DIR, publications: env.PC_SCOUT_MARKET_DIR,
  });
  return { ...disk, series, sampledMs, retention: file ? readRetentionReport(env.PC_SCOUT_RETENTION_REPORT) : null };
}
