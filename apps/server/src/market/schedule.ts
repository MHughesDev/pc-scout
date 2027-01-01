import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { prepareWeeklyPublisher } from './weekly-request.mjs';
import { nextCheck, type Schedule, type ScheduleStore } from './automatic.js';

function reader(db: DatabaseSync) {
  const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const publisher = exists.get('weekly_publisher')
    ? db.prepare('SELECT retryAfter FROM weekly_publisher WHERE id=1 AND retryAfter>?') : null;
  const automatic = exists.get('automatic_market')
    ? db.prepare('SELECT * FROM automatic_market WHERE id=1') : null;
  return (now: number): Schedule => {
    const retryAfter = Number(publisher?.get(now)?.retryAfter ?? 0) || null;
    const row = automatic?.get() as unknown as Schedule | undefined;
    const next = Math.max(row?.next ?? 0, retryAfter ?? 0);
    if (!row) return { state: 'waiting', attempted: null, succeeded: null, installed: 0,
      remaining: null, failures: 0, cached: false, retryAfter, next };
    // The two-minute network deadline leaves time to finish disk work before
    // an interrupted process is reported. Legacy checks lacked cache evidence.
    const { state, attempted, installed, remaining, failures } = row;
    const interrupted = state === 'running' && attempted !== null && now - attempted > 300_000;
    return { state: interrupted ? 'interrupted' : state, attempted, installed, remaining, failures,
      succeeded: row.cached === undefined ? null : row.succeeded, cached: !!row.cached, retryAfter, next };
  };
}

/** Also works before an automatic worker exists or after a manual-only pause.
 * A status read never creates a folder, upgrades a schedule or takes a claim. */
export function weeklyStatus(folder: string, now: number): Schedule {
  const file = join(folder, '.market-writer.sqlite');
  if (!statSync(file, { throwIfNoEntry: false })) return { state: 'waiting', attempted: null, succeeded: null,
    next: 0, installed: 0, remaining: null, failures: 0, cached: false, retryAfter: null };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=100; BEGIN');
    return reader(db)(now);
  } finally { db.close(); }
}

/** The same private folder defines the scope of automatic checks and updates.
 * No transaction stays open during a network call. Each claim owns a unique
 * attempt timestamp, and stale owners cannot mark a newer attempt complete. */
export function scheduleStore(folder: string): ScheduleStore {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, '.market-writer.sqlite'));
  try {
    db.exec(`
      PRAGMA busy_timeout = 100;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS automatic_market (
        id INTEGER PRIMARY KEY CHECK (id=1),
        state TEXT NOT NULL CHECK (state IN ('waiting','running','updated','current','failed','interrupted')),
        attempted INTEGER, succeeded INTEGER,
        next INTEGER NOT NULL DEFAULT 0,
        installed INTEGER NOT NULL DEFAULT 0,
        remaining INTEGER,
        failures INTEGER NOT NULL DEFAULT 0,
        cached INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      INSERT OR IGNORE INTO automatic_market (id, state) VALUES (1, 'waiting');
    `);
    prepareWeeklyPublisher(db);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('automatic_market') WHERE name='cached'").get()) {
      db.exec(`
        ALTER TABLE automatic_market RENAME COLUMN succeeded TO legacySucceeded;
        ALTER TABLE automatic_market ADD COLUMN succeeded INTEGER;
        ALTER TABLE automatic_market ADD COLUMN cached INTEGER NOT NULL DEFAULT 0;
      `);
    }
    db.exec('COMMIT');
    const read = reader(db);
    const claim = db.prepare(`UPDATE automatic_market SET state='running', attempted=?, next=?, installed=0,
      remaining=NULL, cached=0 WHERE id=1 AND next<=?
      AND NOT EXISTS (SELECT 1 FROM weekly_publisher WHERE retryAfter>?)`);
    const progress = db.prepare(`UPDATE automatic_market SET installed=?, remaining=?
      WHERE id=1 AND state='running' AND attempted=?`);
    const finish = db.prepare(`UPDATE automatic_market SET state=?, next=?, failures=?, succeeded=?, remaining=?, cached=?
      WHERE id=1 AND state='running' AND attempted=?`);
    return {
      read,
      claim(at) {
        // A crash or an unwritable completion record still enforces an hour's pause.
        return claim.run(at, nextCheck(at, 1, false), at, at).changes === 1;
      },
      progress(at, count, remaining) {
        if (!progress.run(count, remaining, at).changes) throw new Error('Superseded release check');
      },
      finish(at, now, outcome, pending) {
        const prior = read(now);
        const complete = outcome === 'success' || outcome === 'cached';
        const failures = complete ? 0 : Math.min(6, prior.failures + 1);
        const remaining = pending ?? prior.remaining;
        const state = complete ? prior.installed ? 'updated' : 'current' : outcome;
        finish.run(state, nextCheck(now, failures, !!remaining), failures,
          outcome === 'success' ? now : prior.succeeded, remaining, Number(outcome === 'cached'), at);
      },
      close() { db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
