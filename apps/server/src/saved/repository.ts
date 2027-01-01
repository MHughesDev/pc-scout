import { invalidateArchive } from '../inventory/archive-guard.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SearchQuery } from '@pc-scout/core';
import { transaction } from '../inventory/database.js';
import { scheduleSummary } from './summary.js';
import { safeText, validateQuery } from './validation.js';

export const MAX_SAVED_SEARCHES = 1000;

export class InvalidSearch extends Error {}
export class SearchConflict extends Error {}

function payload(value: unknown, update: boolean) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InvalidSearch();
  const data = value as Record<string, unknown>;
  const keys = ['query', 'name', 'enabled', 'intervalMinutes'];
  if (update) keys.push('revision');
  const { name, enabled, intervalMinutes, revision } = data;
  if (Object.keys(data).some(k => !keys.includes(k)) || !safeText(name, 80)
    || typeof enabled !== 'boolean' || typeof intervalMinutes !== 'number'
    || !Number.isInteger(intervalMinutes) || intervalMinutes < 15 || intervalMinutes > 10080
    || (update && (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1))) {
    throw new InvalidSearch();
  }
  let query: SearchQuery;
  try { query = validateQuery(data.query); } catch { throw new InvalidSearch(); }
  // Set-like filters and key order must not allow a second identical active job.
  const ordered = Object.entries(query).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => [key, Array.isArray(item) ? [...item].sort() : item]);
  return {
    name: name.trim(), query: JSON.stringify(Object.fromEntries(ordered)),
    intervalMinutes, enabled, revision: Number(revision),
  };
}

function decode(row: Record<string, unknown>) {
  return {
    id: String(row.id), name: String(row.name), revision: Number(row.revision),
    format: Number(row.format), query: JSON.parse(String(row.query)) as SearchQuery,
    enabled: !!row.enabled, intervalMinutes: Number(row.interval_min),
    nextRunMs: row.next_ms == null ? null : Number(row.next_ms),
    lastRunMs: row.last_ms == null ? null : Number(row.last_ms), status: String(row.status),
  };
}

export function jitter(random = Math.random) {
  return Math.floor(random() * 30_000);
}

/** One trusted local installation. The caller never supplies an owner, lease or clock. */
export class SavedSearches {
  constructor(private readonly db: DatabaseSync) {}

  list(limit = 50, offset = 0) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isInteger(offset) || offset < 0 || offset > MAX_SAVED_SEARCHES) throw new InvalidSearch();
    const items = this.db.prepare(`
      SELECT * FROM saved_searches WHERE owner = 'local' ORDER BY rowid DESC LIMIT ? OFFSET ?
    `).all(limit, offset).map(decode);
    return { items, total: this.count(), schedules: scheduleSummary(this.db, Date.now()) };
  }

  private count() {
    return Number(this.db.prepare("SELECT count(*) AS n FROM saved_searches WHERE owner = 'local'").get()!.n);
  }

  save(input: unknown, existing?: string, now = Date.now(), random = Math.random) {
    const data = payload(input, existing !== undefined);
    const id = existing ?? randomUUID();
    const next = data.enabled ? now + jitter(random) : null;
    const status = data.enabled ? 'scheduled' : 'paused';
    const db = this.db;
    return transaction(db, () => {
      if (data.enabled && db.prepare(`
        SELECT 1 FROM saved_searches WHERE owner = 'local' AND query = ? AND enabled = 1 AND id <> ?
      `).get(data.query, id)) throw new SearchConflict('An identical search is already scheduled');
      if (existing === undefined) {
        if (this.count() >= MAX_SAVED_SEARCHES) throw new SearchConflict('Saved search limit reached');
        db.prepare(`
          INSERT INTO saved_searches(id, owner, revision, format, name, query, interval_min, enabled, next_ms, status)
          VALUES(?, 'local', 1, 1, ?, ?, ?, ?, ?, ?)
        `).run(id, data.name, data.query, data.intervalMinutes, Number(data.enabled), next, status);
      } else if (db.prepare(`UPDATE saved_searches SET name = ?, revision = revision + 1
        WHERE owner = 'local' AND id = ? AND revision = ? AND query = ? AND enabled = ? AND interval_min = ?`)
        .run(data.name, id, data.revision, data.query, Number(data.enabled), data.intervalMinutes).changes === 0) {
        const changed = db.prepare(`
          UPDATE saved_searches SET revision = revision + 1, format = 1, name = ?, query = ?, interval_min = ?,
            enabled = ?, next_ms = ?, status = ?, token = NULL, lease_ms = NULL, window_ms = NULL
          WHERE owner = 'local' AND id = ? AND revision = ?
        `).run(data.name, data.query, data.intervalMinutes, Number(data.enabled), next, status, id, data.revision);
        if (!changed.changes) throw new SearchConflict('Search changed or deleted');
        db.prepare('DELETE FROM saved_sources WHERE search_id = ?').run(id);
      }
      return decode(db.prepare('SELECT * FROM saved_searches WHERE id = ?').get(id)!);
    });
  }

  pause(id: string, revision: number) {
    // Pausing must stay possible even if a provider has disappeared since the search was saved.
    if (!Number.isSafeInteger(revision) || revision < 1) throw new InvalidSearch();
    return transaction(this.db, () => {
      const result = this.db.prepare(`UPDATE saved_searches SET enabled = 0, revision = revision + 1,
        token = NULL, lease_ms = NULL, window_ms = NULL, next_ms = NULL, status = 'paused'
        WHERE owner = 'local' AND id = ? AND revision = ?`).run(id, revision);
      if (!result.changes) throw new SearchConflict('Search changed or deleted');
      this.db.prepare('DELETE FROM saved_sources WHERE search_id = ?').run(id);
    });
  }

  delete(id: string, revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new InvalidSearch();
    transaction(this.db, () => {
      const removed = this.db.prepare("DELETE FROM saved_searches WHERE owner = 'local' AND id = ? AND revision = ?")
        .run(id, revision);
      if (!removed.changes) throw new SearchConflict('Search changed or deleted');
      invalidateArchive(this.db);
    });
  }
}
