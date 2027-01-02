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
