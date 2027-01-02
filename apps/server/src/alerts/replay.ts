import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FreshnessPolicy } from '@pc-scout/core';
import { transaction } from '../inventory/database.js';
import { readEvidence, storedLifecycle } from '../inventory/freshness.js';
import type { Snapshot } from '../inventory/identity.js';
import { changed, type Event } from './pending.js';
import { deliveryTime, isRule, trustworthy } from './rules.js';

// An older release had no delivery marker. Preserve its immediate notices and
// explicitly read history. Never replay an unpinned, unread delayed reminder.
export const status = `coalesce(json_extract(facts,'$.status'),
  CASE WHEN due_ms>created_ms AND read_ms IS NULL THEN 'queued' ELSE 'delivered' END)`;

function check(row: Record<string, SQLOutputValue>, now: number, policy: FreshnessPolicy) {
  const event = JSON.parse(String(row.facts)) as Event;
  const rule: unknown = JSON.parse(String(row.rule));
  if (!row.enabled || !isRule(rule) || !rule.enabled) return 'disabled';
  if (!event.status) return 'legacy_unverified';
  const data = JSON.parse(String(row.snapshot)) as Snapshot;
  const time = Number(row.observed_ms);
  const lifecycle = storedLifecycle(data, row, time, now, policy);
  const current = { data, time, lifecycle, matched: row.watched === row.sample && !!row.matched };
  if (event.deadline !== undefined && event.deadline <= now) return 'elapsed_deadline';
  if (!trustworthy(current)) return lifecycle.evidence;
  const original = row.original ? JSON.parse(String(row.original)) as Snapshot : undefined;
  const reason = changed(event, original, current, Number(row.decision ?? 0), Number(row.revision), Number(row.search_revision));
  if (reason) return reason;
  const next = deliveryTime(now, rule);
  if (next > now && data.endsAt && next >= Date.parse(data.endsAt)) return 'quiet_past_close';
  return next;
}

/** Local publication and its receipt commit together. No provider request,
 * background worker, OS notification or external delivery is involved. */
export function replay(db: DatabaseSync, now: number, policy: FreshnessPolicy) {
  return transaction(db, () => {
    const ids = db.prepare(`SELECT id FROM alert_events WHERE due_ms<=? AND ${status}='queued'
      ORDER BY due_ms,id LIMIT 101`).all(now);
    const evidence = db.prepare(`SELECT e.facts,saved.enabled,saved.revision AS search_revision,a.rule,a.revision,d.id AS decision,
        w.matched,w.sample_id AS watched,s.id AS sample,s.snapshot,s.observed_ms,o.provider,
        original.snapshot AS original,${readEvidence}
      FROM alert_events e
      JOIN saved_searches saved ON saved.id=e.search_id AND saved.owner='local'
      JOIN alert_rules a ON a.search_id=saved.id
      JOIN offers o ON o.id=e.offer_id JOIN observations s ON s.id=o.latest
      JOIN runs r ON r.id=s.run_id
      LEFT JOIN provider_runs p ON p.run_id=s.run_id AND p.provider=o.provider
      LEFT JOIN provider_quality q ON q.run_id=s.run_id AND q.provider=o.provider
      LEFT JOIN observations original ON original.id=e.sample_id AND original.offer_id=o.id
      LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1
      LEFT JOIN alert_watch w ON w.offer_id=o.id AND w.search_id=e.search_id
      WHERE e.id=?`);
    const finish = db.prepare(`UPDATE alert_events SET facts=json_set(facts,
      '$.status',?,'$.processedMs',?,'$.reason',?) WHERE id=?`);
    const defer = db.prepare(`UPDATE alert_events SET due_ms=?,facts=json_set(facts,'$.due',?) WHERE id=?`);
    let delivered = 0, deferred = 0, suppressed = 0;
    for (const { id } of ids.slice(0, 100)) {
      const row = evidence.get(id!);
      const verdict = row ? check(row, now, policy) : 'missing_evidence';
      if (typeof verdict === 'string') {
        finish.run('suppressed', now, verdict, id!);
        suppressed++;
      } else if (verdict > now) {
        defer.run(verdict, verdict, id!);
        deferred++;
      } else {
        finish.run('delivered', now, null, id!);
        delivered++;
      }
    }
    return { delivered, deferred, suppressed, more: ids.length > 100 };
  });
}
