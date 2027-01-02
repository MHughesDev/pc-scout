import { dirname, isAbsolute, resolve } from 'node:path';
import { selection } from '../market/acquire.js';
import { requestLimits } from '../saved/queue.js';
import { lstatSync, realpathSync, statfsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { INVENTORY_SCHEMA_VERSION } from '../inventory/database.js';
import { seal } from '../inventory/archive-guard.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type HostProfile = {
  root: string;
  reserveBytes: number;
  channels: string[];
  grants: string[];
} & ({ family: 'publication' } | { family: 'saved'; database: string; witness?: string });

class Refusal extends Error {}
function requireHost(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Refusal(reason);
}
function local(path: unknown): path is string {
  return typeof path === 'string' && isAbsolute(path) && resolve(path) === path &&
    !/^[\\/]{2}|[\x00-\x1f]/.test(path) && dirname(path) !== path;
}

// An explicit channel grant covers repeated checks and local retention.
// Source-specific permission, saved consent and request guards still apply.
export function profile(input: unknown, env = process.env): HostProfile {
  requireHost(input && typeof input === 'object', 'invalid_profile');
  const p = input as HostProfile;
  const saved = p.family === 'saved';
  const keys = ['family', 'root', 'reserveBytes', 'channels', 'grants', ...(saved ? ['database', 'witness'] : [])];
  requireHost((saved || p.family === 'publication') && Object.keys(p).every(k => keys.includes(k))
    && local(p.root) && Number.isSafeInteger(p.reserveBytes) && p.reserveBytes > 0, 'invalid_profile');
  requireHost(Array.isArray(p.channels) && p.channels.length && p.channels.every(c => typeof c === 'string' && /^[a-z]+$/.test(c))
    && (saved ? p.channels.length === 1 && p.channels[0] === 'schedules' : selection(['--run=' + p.channels.join(',')])),
    'invalid_channels');
  requireHost(Array.isArray(p.grants) && p.grants.length === p.channels.length &&
    p.channels.every(c => p.grants.includes(c)), 'missing_grant');
  requireHost(!Object.entries(env).some(([k, v]) => /^PC_SCOUT_.*_AUTO$/.test(k) && v === '1'), 'conflicting_automation');
  if (p.family === 'saved') {
    requireHost(local(p.database) && dirname(p.database) === p.root &&
      (p.witness === undefined || (local(p.witness) && !p.witness.startsWith(p.root + '/'))), 'invalid_paths');
    requireHost(env.PC_SCOUT_MODE === 'live' && env.PC_SCOUT_SCHEDULED === '1', 'collection_disabled');
    requireHost((!env.PC_SCOUT_DB || env.PC_SCOUT_DB === p.database)
      && env.PC_SCOUT_ARCHIVE_WITNESS === p.witness, 'conflicting_path');
    try { requestLimits(env); } catch { throw new Refusal('invalid_limits'); }
  } else {
    requireHost(env.PC_SCOUT_SCHEDULED !== '1' &&
      (!env.PC_SCOUT_MARKET_DIR || env.PC_SCOUT_MARKET_DIR === p.root), 'conflicting_path');
  }
  return p;
}


function privatePath(path: string, directory: boolean) {
  const stat = lstatSync(path);
  requireHost(realpathSync.native(path) === path && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1),
    'unsafe_path');
  requireHost(stat.uid === process.getuid?.() && !(stat.mode & 0o077)
    && (stat.mode & 0o700) === (directory ? 0o700 : 0o600), 'private_permissions_required');
}

function persistent(path: string, reserve: number) {
  requireHost(![tmpdir(), '/tmp', '/var/tmp', '/run', '/dev/shm'].some(t => path === t || path.startsWith(t + sep)),
    'temporary_root');
  const fs = statfsSync(path, { bigint: true });
  // Positive allow-list of local storage families. Do not infer durable storage
  // from an arbitrary container overlay, network share or in-memory mount.
  requireHost([0xef53n, 0x58465342n, 0x9123683en, 0x2fc12fc1n].includes(BigInt.asUintN(32, fs.type)),
    'unknown_storage');
  requireHost(fs.bavail * fs.bsize >= BigInt(reserve), 'reserve_exhausted');
}

function inspect<T>(path: string, fn: (db: DatabaseSync) => T) {
  privatePath(path, false);
  function settled() {
    for (const suffix of ['-wal', '-journal', '-shm']) {
      requireHost(!lstatSync(path + suffix, { throwIfNoEntry: false }), 'unsettled_database');
    }
  }
  settled();
  const before = lstatSync(path, { bigint: true });
  // Ordinary read-only opens can create WAL sidecars. Only inspect quiescent
  // files here and refuse any evidence of a concurrent writer.
  const db = new DatabaseSync(pathToFileURL(path).href + '?immutable=1', { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const answer = fn(db);
    settled();
    const after = lstatSync(path, { bigint: true });
    requireHost(before.ino === after.ino && before.ctimeNs === after.ctimeNs, 'changed_database');
    return answer;
  } finally { db.close(); }
}

function publications(root: string) {
  const weekly = join(root, '.market-writer.sqlite');
  if (lstatSync(weekly, { throwIfNoEntry: false })) inspect(weekly, db => {
    db.prepare('SELECT retryAfter FROM weekly_publisher LIMIT 0').all();
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='automatic_market'").get()) {
      db.prepare('SELECT attempted, next, state, failures FROM automatic_market LIMIT 0').all();
    }
  });
  for (const sub of ['catalog', 'storage', 'catalog/histories', 'storage/identifiers']) {
    const dir = join(root, sub);
    if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
    privatePath(dir, true);
    const daily = join(dir, '.catalog.sqlite');
    if (lstatSync(daily, { throwIfNoEntry: false })) inspect(daily, db => {
      // A sibling may use an empty parent database solely as a lock.
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get()) {
        db.prepare('SELECT day FROM daily LIMIT 0').all();
        if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='daily_attempt'").get()) {
          db.prepare('SELECT attempted, leasedUntil, retryAfter, verified FROM daily_attempt LIMIT 0').all();
        }
      }
    });
  }
}

export function checkHost(p: HostProfile, checkStorage = persistent, uid: number | null | undefined = process.getuid?.()) {
  requireHost(uid != null && process.platform === 'linux', 'permissions_unknown');
  privatePath(p.root, true);
  checkStorage(p.root, p.reserveBytes);
  try {
    if (p.family === 'publication') return publications(p.root);
    inspect(p.database, db => {
      requireHost(db.prepare('PRAGMA user_version').get()?.user_version === INVENTORY_SCHEMA_VERSION, 'bad_schema');
      db.prepare('SELECT query, owner, enabled, lease_ms, next_ms FROM saved_searches LIMIT 0').all();
      db.prepare('SELECT provider, run_id, retry_ms FROM saved_sources LIMIT 0').all();
      db.prepare('SELECT offer_id, observed_ms, snapshot FROM observations LIMIT 0').all();
      const mark = seal(db);
      requireHost(!!mark === !!p.witness, 'witness_mismatch');
      if (p.witness && mark) {
        const dir = dirname(p.witness);
        requireHost(dir !== p.root && !p.root.startsWith(dir + sep), 'witness_separation');
        privatePath(dir, true);
        checkStorage(dir, p.reserveBytes);
        inspect(p.witness, authority => {
          const rows = authority.prepare('SELECT lineage, epoch, latest FROM authority LIMIT 2').all();
          requireHost(rows.length === 1 && rows[0]?.lineage === mark.lineage &&
            rows[0].epoch === mark.epoch, 'witness_mismatch');
        });
      }
    });
  } catch (err) {
    if (err instanceof Refusal) throw err;
    throw new Refusal('store_unreadable');
  }
}


export function readProfile(file: string) {
  requireHost(local(file), 'invalid_profile_path');
  requireHost(process.platform === 'linux' && process.getuid, 'permissions_unknown');
  privatePath(dirname(file), true);
  privatePath(file, false);
  requireHost(lstatSync(file).size <= 16_384, 'invalid_profile');
  const p = profile(JSON.parse(readFileSync(file, 'utf8')));
  checkHost(p);
  return p;
}

export function preview(file: string) {
  try {
    const p = readProfile(file);
    return { ok: true, family: p.family, channels: p.channels, reserveBytes: p.reserveBytes,
      command: p.family === 'saved' ? 'collect --run --db=<private>' : 'acquire --run=' + p.channels.join(',') };
  } catch (err) {
    return { ok: false, reason: err instanceof Refusal ? err.message : 'inspection_failed' };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = preview(process.argv.length === 3 ? process.argv[2]! : '');
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 2;
}
