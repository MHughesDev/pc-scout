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
