import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { nextCheck, type Schedule, type ScheduleStore } from './automatic.js';

/** The same private folder defines the scope of automatic checks and updates.
 * No transaction stays open during a network call. Each claim owns a unique
 * attempt timestamp, and stale owners cannot mark a newer attempt complete. */
export function scheduleStore(folder: string): ScheduleStore {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, '.market-writer.sqlite'));
  try {
    db.exec(`
      PRAGMA busy_timeout = 100;
      CREATE TABLE IF NOT EXISTS automatic_market (
        id INTEGER PRIMARY KEY CHECK (id=1),
        state TEXT NOT NULL CHECK (state IN ('waiting','running','updated','current','failed','interrupted')),
        attempted INTEGER, succeeded INTEGER,
        next INTEGER NOT NULL DEFAULT 0,
        installed INTEGER NOT NULL DEFAULT 0,
        remaining INTEGER,
        failures INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      INSERT OR IGNORE INTO automatic_market (id, state) VALUES (1, 'waiting');
    `);
    const get = db.prepare('SELECT state, attempted, succeeded, next, installed, remaining, failures FROM automatic_market WHERE id=1');
    const claim = db.prepare(`UPDATE automatic_market SET state='running', attempted=?, next=?, installed=0,
      remaining=NULL WHERE id=1 AND next<=?`);
    const progress = db.prepare(`UPDATE automatic_market SET installed=?, remaining=?
      WHERE id=1 AND state='running' AND attempted=?`);
    const finish = db.prepare(`UPDATE automatic_market SET state=?, next=?, failures=?, succeeded=?, remaining=?
      WHERE id=1 AND state='running' AND attempted=?`);
    const read = (now: number) => {
      const row = get.get() as unknown as Schedule;
      // Network work has a two-minute deadline. Give the process time to
      // finish disk I/O before classifying a stranded claim as interrupted.
      if (row.state === 'running' && row.attempted !== null && now - row.attempted > 300_000) {
        return { ...row, state: 'interrupted' as const };
      }
      return row;
    };
    return {
      read,
      claim(at) {
        // A crash or an unwritable completion record still enforces an hour's pause.
        return claim.run(at, nextCheck(at, 1, false), at).changes === 1;
      },
      progress(at, count, remaining) {
        if (!progress.run(count, remaining, at).changes) throw new Error('Superseded release check');
      },
      finish(at, now, outcome, pending) {
        const prior = read(now);
        const success = outcome === 'success';
        const failures = success ? 0 : Math.min(6, prior.failures + 1);
        const remaining = pending ?? prior.remaining;
        const state = success ? prior.installed ? 'updated' : 'current' : outcome;
        finish.run(state, nextCheck(now, failures, !!remaining), failures,
          success ? now : prior.succeeded, remaining, at);
      },
      close() { db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
