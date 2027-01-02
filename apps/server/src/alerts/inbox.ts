import { replay, status } from './replay.js';
import { changed, queue, type Event } from './pending.js';
import { readEvidence, storedLifecycle } from '../inventory/freshness.js';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { type FreshnessPolicy, type SearchQuery } from '@pc-scout/core';
import { transaction } from '../inventory/database.js';
import type { Snapshot } from '../inventory/identity.js';
import { InvalidSearch, SearchConflict } from '../saved/repository.js';
import { defaultRule, detect, isRule, trustworthy, type Change, type Sample } from './rules.js';

export interface AlertContext {
  searchId: string;
  provider: string;
  matched: ReadonlySet<string>;
}

function snapshot(value: SQLOutputValue | undefined) {
  return JSON.parse(String(value)) as Snapshot;
}

type Row = Record<string, SQLOutputValue>;

// Evaluate freshness from the same source facts that Inventory uses.
function latest(row: Row, now: number, policy: FreshnessPolicy, matched: boolean): Sample {
  const data = snapshot(row.snapshot);
  const time = Number(row.observed_ms);
  const lifecycle = storedLifecycle(data, row, time, now, policy);
  return { data, time, lifecycle, matched };
}

const evidence = `
  s.id AS sample, o.id AS offer, o.provider, o.external_id, s.snapshot, s.observed_ms,
  ${readEvidence}`;
const provenance = `
  JOIN runs r ON r.id = s.run_id
  JOIN provider_runs p ON p.run_id = s.run_id AND p.provider = o.provider
  LEFT JOIN provider_quality q ON q.run_id = s.run_id AND q.provider = o.provider`;

export class Alerts {
  constructor(private readonly db: DatabaseSync, private readonly freshness: FreshnessPolicy) {}

  settings(id: string) {
    const row = this.db.prepare(`SELECT a.revision, a.rule, s.revision AS searchRevision
      FROM saved_searches s LEFT JOIN alert_rules a ON a.search_id = s.id
      WHERE s.id = ? AND s.owner = 'local'`).get(id);
    if (!row) throw new SearchConflict('Saved search no longer exists');
    const rule: unknown = row.rule ? JSON.parse(String(row.rule)) : { ...defaultRule };
    if (!isRule(rule)) throw new InvalidSearch();
    return { searchRevision: Number(row.searchRevision), revision: Number(row.revision ?? 0), rule };
  }

  configure(id: string, input: unknown, now = Date.now()) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(k => !['rule', 'revision', 'searchRevision'].includes(k))) throw new InvalidSearch();
    const { rule, revision, searchRevision } = input as Record<string, unknown>;
    if (!isRule(rule) || !Number.isSafeInteger(revision) || !Number.isSafeInteger(searchRevision)) throw new InvalidSearch();
    return transaction(this.db, () => {
      const before = this.settings(id);
      if (revision !== before.revision || searchRevision !== before.searchRevision) {
        throw new SearchConflict('Alert rules or saved filters changed');
      }
      this.db.prepare(`INSERT INTO alert_rules(search_id, rule, revision) VALUES(?, ?, 1)
        ON CONFLICT(search_id) DO UPDATE SET rule = excluded.rule, revision = revision + 1`)
        .run(id, JSON.stringify(rule));
      // A changed policy cannot leave a future reminder under its old terms.
      this.db.prepare('DELETE FROM alert_events WHERE search_id = ? AND due_ms > ?').run(id, now);
      return this.settings(id);
    });
  }

  /** Called inside the ledger's fenced transaction after storage and quality accounting. */
  observe({ searchId, provider, matched }: AlertContext, runId: string, now: number) {
    const db = this.db;
    const saved = db.prepare(`
      SELECT a.rule, a.revision, s.revision AS search_revision, s.query FROM saved_searches s JOIN alert_rules a ON a.search_id = s.id
      JOIN saved_sources x ON x.search_id = s.id AND x.provider = ? AND x.run_id = ?
      WHERE s.id = ? AND s.enabled = 1 AND s.owner = 'local' AND x.state IN ('done', 'partial')
    `).get(provider, runId, searchId);
    if (!saved) return;
    const rule: unknown = JSON.parse(String(saved.rule));
    if (!isRule(rule) || !rule.enabled) return;
    const query = JSON.parse(String(saved.query)) as SearchQuery;
    const rows = db.prepare(`SELECT ${evidence},
        d.id AS decision, w.state AS prior_state, w.matched AS seen, w.observed_ms AS prior_ms, old.snapshot AS prior
      FROM observations s JOIN offers o ON o.id = s.offer_id AND o.latest = s.id
      ${provenance}
      LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1
      LEFT JOIN alert_watch w ON w.search_id = ? AND w.offer_id = o.id
      LEFT JOIN observations old ON old.id = w.sample_id
      WHERE s.run_id = ? AND o.provider = ?`).all(searchId, runId, provider);
    const remember = db.prepare(`
      INSERT INTO alert_watch(search_id, offer_id, sample_id, observed_ms, state, matched)
      VALUES(?, ?, ?, ?, ?, ?)
      ON CONFLICT(search_id, offer_id) DO UPDATE SET sample_id = excluded.sample_id,
        observed_ms = excluded.observed_ms, state = excluded.state, matched = max(matched, excluded.matched)
    `);
    const enqueue = db.prepare(`
      INSERT INTO alert_events(search_id, offer_id, sample_id, kind, change_key, created_ms, due_ms, title, facts)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM alert_events WHERE search_id = ? AND offer_id = ? AND kind = ? AND created_ms > ?
          AND coalesce(json_extract(facts,'$.status'),'delivered') NOT IN ('retracted','suppressed')
      ) ON CONFLICT(search_id, offer_id, kind, change_key) DO NOTHING
    `);
    const pending = db.prepare(`
      SELECT e.id, e.facts, original.snapshot
      FROM alert_events e LEFT JOIN observations original ON original.id=e.sample_id AND original.offer_id=e.offer_id
      WHERE e.search_id=? AND e.offer_id=? AND json_extract(e.facts,'$.status')='queued'
    `);
    const retract = db.prepare(`UPDATE alert_events SET facts=json_set(facts,
      '$.status','retracted','$.reason',?,'$.processedMs',?) WHERE id=?`);
    for (const row of rows) {
      const curr = latest(row, now, this.freshness, matched.has(provider + ':' + String(row.external_id)));
      if (!trustworthy(curr) || (row.prior_ms != null && curr.time <= Number(row.prior_ms))) continue;
      const prev = row.prior ? {
        data: snapshot(row.prior), time: Number(row.prior_ms), matched: !!row.seen,
        lifecycle: { ...curr.lifecycle, state: String(row.prior_state) as Sample['lifecycle']['state'] },
      } : undefined;
      const changes = detect(rule, curr, prev, !!row.seen, !!query.includeShippingInPrice, query.currency ?? 'USD', now);
      // A queue entry can already be overdue after downtime. It remains
      // retractable until it has actually reached the local inbox.
      const decision = Number(row.decision ?? 0), revision = Number(saved.revision);
      const searchRevision = Number(saved.search_revision);
      for (const item of pending.all(searchId, row.offer!)) {
        const reason = changed(JSON.parse(String(item.facts)) as Event,
          item.snapshot ? snapshot(item.snapshot) : undefined, curr, decision, revision, searchRevision);
        if (reason) retract.run(reason, now, item.id!);
      }
      for (const change of changes) {
        const cutoff = now - rule.cooldownMinutes * 60_000;
        enqueue.run(searchId, row.offer!, row.sample!, change.kind, change.deadline ?? row.sample!,
          now, change.due, curr.data.title, JSON.stringify(queue(change, decision, revision, searchRevision, now)),
          searchId, row.offer!, change.kind, cutoff);
      }
      remember.run(searchId, row.offer!, row.sample!, curr.time, curr.lifecycle.state, Number(curr.matched));
    }
  }

  replay(now = Date.now()) {
    return replay(this.db, now, this.freshness);
  }

  page(before?: string, now = Date.now()) {
    if (before !== undefined && !/^\d{1,15}:[1-9]\d{0,14}$/.test(before)) throw new InvalidSearch();
    const [due, id] = before ? before.split(':').map(Number) : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
    const rows = this.db.prepare(`SELECT ${evidence}, e.id, e.facts, e.title, e.read_ms, e.created_ms,
      e.due_ms, e.sample_id, saved.name FROM alert_events e
      JOIN saved_searches saved ON saved.id = e.search_id AND saved.owner = 'local'
      JOIN offers o ON o.id = e.offer_id JOIN observations s ON s.id = o.latest
      ${provenance}
      WHERE ${status}='delivered'
        AND e.due_ms <= ? AND (e.due_ms, e.id) < (?, ?)
      ORDER BY e.due_ms DESC, e.id DESC LIMIT 31`).all(now, due!, id!);
    const items = rows.slice(0, 30).map(row => {
      const current = latest(row, now, this.freshness, true);
      return {
        id: Number(row.id), offerId: Number(row.offer), provider: String(row.provider), name: String(row.name),
        title: String(row.title), read: row.read_ms !== null, observedMs: Number(row.created_ms),
        dueMs: Number(row.due_ms), change: JSON.parse(String(row.facts)) as Change,
        // Keep a listing link available even when the notice refers to an older observation.
        latestUrl: current.lifecycle.state === 'ended' || current.lifecycle.state === 'removed'
          ? undefined : current.data.url,
        evidence: current.lifecycle.evidence, superseded: row.sample_id !== row.sample,
      };
    });
    const last = items.at(-1);
    const audit = before ? [] : this.db.prepare(`SELECT json_extract(facts,'$.status') AS disposition,
      json_extract(facts,'$.reason') AS reason,count(*) AS events FROM alert_events e
      JOIN saved_searches saved ON saved.id=e.search_id AND saved.owner='local'
      WHERE json_extract(facts,'$.status') IN ('retracted','suppressed')
      GROUP BY disposition,reason ORDER BY events DESC,reason LIMIT 32`).all();
    return { items, next: rows.length > 30 && last ? last.dueMs + ':' + last.id : null,
      ...(audit.length ? { audit } : {}) };
  }

  markRead(id: number, now = Date.now()) {
    if (!Number.isSafeInteger(id) || id < 1) throw new InvalidSearch();
    this.db.prepare(`UPDATE alert_events SET read_ms = coalesce(read_ms, ?)
      WHERE id = ? AND due_ms <= ? AND ${status}='delivered'`)
      .run(now, id, now);
  }
}
