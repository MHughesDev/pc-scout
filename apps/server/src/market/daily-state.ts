import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const dayMs = 86_400_000;
const automaticHour = 13 * 3600_000;
const leaseMs = 5 * 60_000;

type State = 'running' | 'checked' | 'cached' | 'failed' | 'interrupted';
interface Attempt {
  state: State;
  attempted: number;
  leasedUntil: number;
  retryAfter: number;
  verified: number | null;
  verifiedDay: string | null;
  lastAddition: number | null;
}

/** Retain the existing daily row so an upgrade cannot repeat a CLI attempt.
 * A real download also holds a short fence spanning a possible UTC rollover. */
export function reserveDay(db: DatabaseSync, at: number, token?: string) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily (id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS daily_attempt (
      id INTEGER PRIMARY KEY CHECK(id=1), token TEXT, state TEXT NOT NULL,
      attempted INTEGER NOT NULL, leasedUntil INTEGER NOT NULL, retryAfter INTEGER NOT NULL DEFAULT 0,
      verified INTEGER, verifiedDay TEXT, lastAddition INTEGER
    ) STRICT;
  `);
  if (db.prepare('SELECT 1 FROM daily_attempt WHERE leasedUntil > ? OR retryAfter > ?').get(at, at)) return false;
  const date = new Date(at).toISOString().slice(0, 10);
  const claimed = db.prepare(`INSERT INTO daily VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET day=excluded.day WHERE daily.day < excluded.day`).run(date).changes === 1;
  if (claimed && token) {
    db.prepare(`INSERT INTO daily_attempt(id, token, state, attempted, leasedUntil)
      VALUES(1, ?, 'running', ?, ?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,
      state='running', attempted=excluded.attempted, leasedUntil=excluded.leasedUntil`)
      .run(token, at, at + leaseMs);
  }
  return claimed;
}

export function requireLease(db: DatabaseSync, token: string, now: number) {
  if (!db.prepare('SELECT 1 FROM daily_attempt WHERE token=? AND attempted<=? AND leasedUntil>?')
    .get(token, now, now)) throw new Error('Catalog lease expired');
}

export function finishDay(db: DatabaseSync, token: string, now: number, state: Exclude<State, 'running'>,
  day?: string, added = 0) {
  requireLease(db, token, now);
  const verified = state === 'checked' && day;
  db.prepare(`UPDATE daily_attempt SET state=?, token=NULL, leasedUntil=0,
    verified=coalesce(?,verified), verifiedDay=coalesce(?,verifiedDay),
    lastAddition=coalesce(?,lastAddition) WHERE token=?`)
    .run(state, verified ? now : null, verified || null, added > 0 ? now : null, token);
}

function current(folder: string | null): { date?: string; attempt?: Attempt } {
  if (!folder) return {};
  const path = join(folder, '.catalog.sqlite');
  if (!existsSync(path)) return {};
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=100; BEGIN');
    const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    const date = exists.get('daily') ? db.prepare('SELECT day FROM daily WHERE id=1').get()?.day : null;
    const attempt = exists.get('daily_attempt') ? db.prepare(`SELECT state, attempted, leasedUntil, retryAfter,
      verified, verifiedDay, lastAddition FROM daily_attempt WHERE id=1`).get() : undefined;
    return { date: date ? String(date) : undefined, attempt: attempt as unknown as Attempt | undefined };
  } finally { db.close(); }
}

/** A pure read. Polling from a browser must never create a directory or reserve a day. */
export function dailyStatus(folder: string | null, now: number, peer?: string | null) {
  const { date, attempt } = current(folder);
  // Separate UTC reservations for each publication. Only in-flight leases and
  // publisher cooldowns prevent a different feed on the same host from running.
  const sibling = peer ? current(peer).attempt : undefined;
  const lease = attempt?.leasedUntil ?? 0;
  const busyUntil = sibling?.leasedUntil ?? 0;
  const retry = Math.max(attempt?.retryAfter ?? 0, sibling?.retryAfter ?? 0);
  const today = Math.floor(now / dayMs) * dayMs;
  const eligible = Math.max(now, lease, busyUntil, retry, date ? Date.parse(date) + dayMs : 0);
  const next = Math.min(8_640_000_000_000_000, Math.max(eligible, Math.floor(eligible / dayMs) * dayMs + automaticHour));
  if (!Number.isFinite(next) || next < today) throw new Error('Invalid catalog schedule');
  const expired = attempt?.state === 'running' && lease <= now;
  return {
    state: expired ? 'interrupted' : attempt?.state ?? (date ? 'unmeasured' : 'waiting'),
    attempted: attempt?.attempted ?? null, attemptedDay: date ?? null, next,
    publisherBusyUntil: busyUntil > now ? busyUntil : null,
    retryAfter: retry > now ? retry : null, lastVerified: attempt?.verified ?? null,
    verifiedDay: attempt?.verifiedDay ?? null, lastAddition: attempt?.lastAddition ?? null,
  };
}
