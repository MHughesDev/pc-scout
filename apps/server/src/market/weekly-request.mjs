import { publicationRequest } from '@pc-scout/providers/wire-budget';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cachedResponse, retryAfterMs } from '@pc-scout/providers/response-policy';

const maxTime = 8_640_000_000_000_000;

// Cooldowns apply to the entire Pricify publication, including raw files at
// pinned revisions. Manual backfills may run outside the automatic schedule.
export function prepareWeeklyPublisher(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS weekly_publisher (
    id INTEGER PRIMARY KEY CHECK (id=1), retryAfter INTEGER NOT NULL
  ) STRICT`);
}

function pauseUntil(response, now) {
  const { headers, status } = response;
  const retry = status >= 400 ? retryAfterMs(headers.get('retry-after'), now) : 0;
  const exhausted = headers.get('x-ratelimit-remaining') === '0' || status === 429;
  const reset = headers.get('x-ratelimit-reset');
  const until = exhausted && reset && /^\d+$/.test(reset) ? Number(reset) * 1000 : 0;
  const delay = Math.max(retry ?? 0, until - now);
  // If the sender reported exhaustion but no usable reset, avoid immediate retries.
  return Math.min(maxTime, now + (delay || (exhausted ? 60_000 : 0)));
}

export async function withWeeklyPolicy(folder, request, now, run) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, '.market-writer.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000');
    prepareWeeklyPublisher(db);
    const held = db.prepare('SELECT retryAfter FROM weekly_publisher WHERE retryAfter > ?');
    const defer = db.prepare(`INSERT INTO weekly_publisher VALUES(1, ?)
      ON CONFLICT(id) DO UPDATE SET retryAfter=max(retryAfter, excluded.retryAfter)`);
    let cached = false;
    const read = async (url, init) => {
      const block = held.get(now());
      if (block) throw new Error('Price publication paused until ' + new Date(block.retryAfter).toISOString());
      init.signal.throwIfAborted();
      const response = await publicationRequest('weekly', url, { ...init, cache: 'no-store' }, request, now);
      try {
        const at = now();
        const until = pauseUntil(response, at);
        // Commit the delay on receipt, before reading or validating any body.
        if (until > at) defer.run(until);
        cached ||= cachedResponse(response.headers);
        return response;
      } catch (error) {
        void response.body?.cancel().catch(() => {});
        throw error;
      }
    };
    const result = await run(read);
    return { ...result, cached };
  } finally { db.close(); }
}
