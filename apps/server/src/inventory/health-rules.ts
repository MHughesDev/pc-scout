import type { DatabaseSync } from 'node:sqlite';
import type { FreshnessPolicy } from '@pc-scout/core';
import { LEASE_MS, requestLimits } from '../saved/queue.js';

const hour = 3_600_000;
export const minimumJobs = 3;
export const sampleLimit = 12;

export interface ExpectedWindow {
  provider: string;
  schedule: 'active' | 'paused' | 'invalid';
  cadenceMs: number;
  targetMs: number | null;
  expectedMs: number | null;
  nextMs: number | null;
}

/** Lower bound only. This reader never claims work, reserves budget, checks
 * credentials or assumes the worker will be running at the next opportunity. */
export function expectedWindows(db: DatabaseSync, now: number, policy: FreshnessPolicy) {
  const schedules = db.prepare(`
    SELECT x.value AS provider, max(s.enabled) AS enabled, max(s.status='paused') AS paused,
      min(s.interval_min) FILTER (WHERE s.enabled=1) AS cadence,
      min(max(coalesce(s.lease_ms,0),coalesce(c.until_ms,0),s.next_ms,CASE
        WHEN s.window_ms IS NULL THEN 0
        ELSE coalesce(p.retry_ms,s.window_ms+s.interval_min*60000) END))
        FILTER (WHERE s.enabled=1) AS next
    FROM saved_searches s JOIN json_each(s.query,'$.includeProviders') x
    LEFT JOIN saved_sources p ON p.search_id=s.id AND p.provider=x.value
    LEFT JOIN scheduled_cooldowns c ON c.provider=x.value
    WHERE s.owner='local' AND json_type(s.query,'$.includeProviders')='array'
      AND x.type='text' AND length(x.value) BETWEEN 1 AND 100
    GROUP BY x.value ORDER BY x.value`).all();
  const windows = new Map<string, ExpectedWindow>();
  if (!schedules.length) return windows;
  let limits;
  try { limits = requestLimits(); } catch { /* No valid local estimate. */ }
  const global = limits ? db.prepare(`SELECT sent_ms FROM scheduled_requests WHERE sent_ms>?
    ORDER BY sent_ms DESC LIMIT 1 OFFSET ?`).get(now - hour, limits.global - 1) : null;
  const specific = db.prepare(`SELECT sent_ms FROM scheduled_requests WHERE provider=? AND sent_ms>?
    ORDER BY sent_ms DESC LIMIT 1 OFFSET ?`);
  for (const row of schedules) {
    const provider = String(row.provider);
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(provider)) continue;
    const target = policy.get('@' + provider.toLowerCase()) ?? policy.get('*');
    const cadenceMs = Number(row.cadence) * 60_000;
    const targetMs = target ? target * 60_000 : null;
    const source = row.enabled && limits ? specific.get(provider, now - hour, limits.source - 1) : null;
    windows.set(provider, {
      provider, targetMs, cadenceMs,
      schedule: row.enabled ? 'active' : row.paused ? 'paused' : 'invalid',
      expectedMs: row.enabled && targetMs ? Math.max(cadenceMs, targetMs) + LEASE_MS : null,
      nextMs: row.enabled && limits ? Math.max(now, Number(row.next), global ? Number(global.sent_ms) + hour : 0,
        source ? Number(source.sent_ms) + hour : 0) : null,
    });
  }
  return windows;
}

export type Check = {
  at: number;
  started: number;
  kind: 'failure' | 'layout' | 'empty' | 'rows' | 'unknown';
};

type Reason = 'overdue' | 'failure' | 'layout' | 'empty';
type Issue = { sinceMs: number; support: number; resolvedMs: number | null };

/** Recompute the latest episode per signal. Repeated reads have no side effects.
 * Terminal jobs supply one vote each, regardless of retries or wire count. */
export function evaluate(window: ExpectedWindow, checks: Check[], now: number) {
  const issues = new Map<Reason, Issue>();
  const open = (reason: Reason, at: number, support: number) => {
    const previous = issues.get(reason);
    if (previous && previous.resolvedMs == null) previous.support = Math.max(support, previous.support);
    else issues.set(reason, { sinceMs: at, support, resolvedMs: null });
  };
  let measured = 0, streak = 0, priorRows = 0, lastComplete: number | null = null;
  let previous: Check['kind'] | undefined;
  const overdue = (at: number) => {
    if (measured < minimumJobs || lastComplete === null || window.expectedMs === null) return;
    const deadline = lastComplete + window.expectedMs;
    if (at >= deadline) open('overdue', deadline, measured);
  };
  if (window.schedule === 'active') for (const check of checks) {
    const { at, kind } = check;
    if (kind === 'unknown') continue;
    overdue(at);
    measured++;
    streak = kind === previous ? streak + 1 : 1;
    previous = kind;
    if (kind === 'rows' || kind === 'empty') {
      for (const [reason, issue] of issues) {
        if (issue.resolvedMs === null && (reason !== 'empty' || kind === 'rows')) issue.resolvedMs = at;
      }
      lastComplete = check.started;
      if (kind === 'rows') priorRows++;
    }
    if (streak >= minimumJobs && (kind === 'failure' || kind === 'layout' ||
        (kind === 'empty' && priorRows >= minimumJobs))) open(kind, at, streak);
  }
  overdue(now);
  const signals = [...issues].map(([reason, issue]) => ({ reason, ...issue,
    state: issue.resolvedMs !== null ? 'resolved' as const :
      now - issue.sinceMs >= window.cadenceMs ? 'ongoing' as const : 'new' as const,
  }));
  const status = window.schedule !== 'active' ? window.schedule :
    measured < minimumJobs ? 'sparse' as const : signals.some(s => s.state !== 'resolved') ? 'open' as const :
      signals.length ? 'resolved' as const : 'quiet' as const;
  return { ...window, status, sampled: checks.length, measured, lastComplete, signals };
}

export function healthIncidents(db: DatabaseSync, now: number, policy: FreshnessPolicy) {
  const windows = expectedWindows(db, now, policy);
  const samples = new Map<string, Check[]>();
  const tracking = !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='scheduled_jobs_v1' AND type='table'").get();
  if (tracking && windows.size) {
    const rows = db.prepare(`
      WITH jobs AS (
        SELECT j.provider, r.started_ms, r.finished_ms,
          CASE WHEN q.cache_hits IS NOT 0 OR q.requests IS NULL OR q.requests<1 THEN 'unknown'
            WHEN q.layout_errors>0 OR q.unreconciled>0 THEN 'layout'
            WHEN p.state IN ('timeout','rate_limited','error') THEN 'failure'
            WHEN p.state<>'done' OR r.outcome<>'completed' OR q.partial OR p.rejected>0 THEN 'unknown'
            WHEN q.source_rows=0 THEN 'empty' ELSE 'rows' END AS kind,
          row_number() OVER (PARTITION BY j.provider ORDER BY j.finished_ms DESC,j.job DESC) AS n
        FROM scheduled_jobs_v1 j
        JOIN scheduled_attempts_v1 a ON a.job=j.job
        JOIN collection_events e ON e.run_id=a.run_id AND e.origin='schedule'
        JOIN runs r ON r.id=a.run_id AND r.finished_ms=j.finished_ms
        JOIN provider_runs p ON p.run_id=a.run_id AND p.provider=j.provider
        LEFT JOIN provider_quality q ON q.run_id=a.run_id AND q.provider=j.provider
        WHERE j.finished_ms>? AND j.finished_ms<=? AND r.started_ms BETWEEN j.opened_ms AND j.finished_ms
          AND j.terminal NOT IN ('deferred','cancelled'))
      SELECT * FROM jobs WHERE n<=? ORDER BY provider,n DESC`).iterate(now - 168 * hour, now, sampleLimit);
    for (const row of rows) {
      const provider = String(row.provider);
      if (!windows.has(provider)) continue;
      const checks = samples.get(provider) ?? [];
      checks.push({ at: Number(row.finished_ms), started: Number(row.started_ms), kind: row.kind as Check['kind'] });
      samples.set(provider, checks);
    }
  }
  return { tracking, minimumJobs, sampleLimit, providers: [...windows.values()]
    .map(window => evaluate(window, samples.get(window.provider) ?? [], now)) };
}
