import { statSync, statfsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

export function storagePressure(db: DatabaseSync) {
  const file = db.prepare('PRAGMA database_list').all().find(row => row.name === 'main')?.file;
  if (!file || typeof file !== 'string') return { walBytes: 0, freeBytes: Number.MAX_SAFE_INTEGER };
  const size = statfsSync(file, { bigint: true });
  return { walBytes: statSync(file + '-wal', { throwIfNoEntry: false })?.size ?? 0,
    freeBytes: Number(size.bavail * size.bsize) };
}

// Only an operator or a rehearsal initiates a passive checkpoint. No waiting
// for readers, destructive journal resets or changes to synchronous mode.
export function sampleCheckpoint(db: DatabaseSync) {
  const row = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get()!;
  const frames = Number(row.log), copied = Number(row.checkpointed);
  return { ...storagePressure(db), frames, copied, blocked: !!row.busy || copied < frames };
}

export function readPolicy(env = process.env) {
  function limit(key: string, fallback: number) {
    const raw = env[key];
    if (raw === undefined) return fallback;
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw Error('Invalid reader policy');
    return Number(raw);
  }
  return { reserve: limit('PC_SCOUT_READ_RESERVE_BYTES', 64 * 1024 ** 2),
    wal: limit('PC_SCOUT_READ_WAL_BYTES', 256 * 1024 ** 2),
    deadline: Math.min(120_000, limit('PC_SCOUT_READ_MAX_MS', 120_000)) };
}

// Evaluate outstanding frames when the file is large. The retained WAL file
// may stay at its high-water size even after a complete checkpoint.
export function admitReader(db: DatabaseSync, policy = readPolicy()) {
  const pressure = storagePressure(db);
  if (pressure.freeBytes < policy.reserve + 8 * 1024 ** 2) throw Error('Recovery reserve protected');
  if (pressure.walBytes >= policy.wal) {
    const state = sampleCheckpoint(db);
    if (state.blocked) throw Error('Reader deferred until WAL drains');
  }
  return policy;
}

/** Limit one dedicated read worker. A canceled report must not win a race
 * against termination. The operating system may finish a native call first. */
export function watchReader(db: DatabaseSync, policy: ReturnType<typeof readPolicy>, cancel: () => void) {
  let stopped = false;
  const abort = () => {
    if (!stopped) {
      stop();
      cancel();
    }
  };
  const deadline = setTimeout(abort, policy.deadline);
  const check = setInterval(() => {
    try { admitReader(db, policy); } catch { abort(); }
  }, 1000);
  function stop() {
    clearTimeout(deadline);
    clearInterval(check);
    stopped = true;
  }
  return stop;
}
