import type { DatabaseSync } from 'node:sqlite';
import { QUALITY_REASONS } from '@pc-scout/core';
import { transaction } from './database.js';

export const capacity = 512;
export const lifetimeMs = 7 * 86_400_000;

// The queue holds rejection summaries only. Never retain original inputs,
// listing keys, run IDs, search text, URLs or arbitrary provider messages.
export function quarantineWriter(db: DatabaseSync) {
  transaction(db, () => db.exec(`
    CREATE TABLE IF NOT EXISTS source_quarantine_v1 (
      id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, parser INTEGER NOT NULL,
      reason TEXT NOT NULL, affected INTEGER NOT NULL, expires_ms INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS quarantine_expiry ON source_quarantine_v1(expires_ms)
  `));
  const insert = db.prepare(`INSERT INTO source_quarantine_v1(provider,parser,reason,affected,expires_ms)
    SELECT p.provider, r.parser_version, ?, ?, ? FROM provider_runs p JOIN runs r ON p.run_id=r.id
    WHERE p.run_id=? AND p.provider=?`);
  const storage = db.prepare(`INSERT INTO source_quarantine_v1(provider,parser,reason,affected,expires_ms)
    SELECT p.provider, r.parser_version, 'storage_rejected', p.rejected, ? FROM provider_runs p
      JOIN runs r ON p.run_id=r.id WHERE p.run_id=? AND p.provider=? AND p.rejected>0`);
  const purge = db.prepare('DELETE FROM source_quarantine_v1 WHERE expires_ms<=?');
  const trim = db.prepare(`DELETE FROM source_quarantine_v1 WHERE id<=(
    SELECT id FROM source_quarantine_v1 ORDER BY id DESC LIMIT 1 OFFSET ?)`);
  return (run: string, provider: string, reasons: Record<string, number>, now = Date.now()) => {
    purge.run(now);
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(provider)) return;
    const expires = now + lifetimeMs;
    let changed = Number(storage.run(expires, run, provider).changes);
    for (const reason of QUALITY_REASONS) {
      const n = reasons[reason];
      if (n && Number.isSafeInteger(n) && n > 0) {
        changed += Number(insert.run(reason, n, expires, run, provider).changes);
      }
    }
    if (changed) trim.run(capacity);
  };
}

/** Private operator functions only. Expired notices disappear on read and are
 * removed physically on the next measured write or explicit maintenance. */
export function quarantine(db: DatabaseSync, now = Date.now()) {
  return db.prepare(`SELECT id, provider, parser, reason, affected, expires_ms AS expiresMs
    FROM source_quarantine_v1 WHERE expires_ms>? ORDER BY id DESC LIMIT ?`).all(now, capacity);
}

export function eraseQuarantine(db: DatabaseSync, id: number | 'expired', now = Date.now()) {
  if (id === 'expired') return Number(db.prepare('DELETE FROM source_quarantine_v1 WHERE expires_ms<=?').run(now).changes);
  if (!Number.isSafeInteger(id) || id < 1) throw new RangeError('Invalid quarantine ID');
  return Number(db.prepare('DELETE FROM source_quarantine_v1 WHERE id=?').run(id).changes);
}

/** No payload to replay. Require a separately permitted, reviewed replacement
 * file for this source. Retail import validates its scope and replay identity. */
export async function reviewReplacement(database: string, id: number, args: string[], reviewed: boolean) {
  if (reviewed !== true || !Number.isSafeInteger(id) || id < 1 || !database || database === ':memory:') {
    throw new Error('A private reviewed file and active rejection notice are required');
  }
  const { retailArguments } = await import('./retail-import.js');
  const { importRetailFile } = await import('./retail-file.js');
  const { DatabaseSync } = await import('node:sqlite');
  const { scope } = retailArguments(args);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const row = db.prepare('SELECT provider FROM source_quarantine_v1 WHERE id=? AND expires_ms>?').get(id, Date.now());
    if (!row || scope.source !== row.provider) throw new Error('Unknown, expired or mismatched rejection notice');
  } finally { db.close(); }
  return importRetailFile(args, database);
}
