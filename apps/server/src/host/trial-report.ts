import { readFileSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selection, type Plan } from '../market/acquire.js';

type Channel = Plan['sources'][number];
const day = 86_400_000;
const units: Record<Channel, string> = {
  catalog: 'dated_catalog_asks', storage: 'dated_storage_asks', identifiers: 'seller_identified_rows',
  histories: 'priced_group_days', weekly: 'daily_lows',
};
export interface Trial {
  kind: 'simulation' | 'private';
  hostAlias: string;
  startMs: number;
  channels: Channel[];
  grants: Channel[];
  maxBytes: number;
  maxRequests: number;
  restartMs: number;
  days: DailyReport[];
}

export interface DailyReport {
  startMs: number;
  downtimeMs: number;
  rebootAt?: number;
  storageBytes: number;
  results: ChannelDay[];
}
interface ChannelDay {
  source: Channel;
  due: boolean;
  status: 'checked' | 'cached' | 'failed' | 'deferred' | 'interrupted';
  requests: number;
  /** Independent keyed reconciliation against reopened files (net distinct new keys). */
  before: number;
  reopened: number;
  additions: number;
  removed: number;
  reportedAdded: number | null;
  recoverableGaps: number;
  lostGaps: number;
  lastAttempt: number | null;
  lastVerified: number | null;
}

function requireTrial(value: unknown): asserts value {
  if (!value) throw Error('Trial evidence incomplete or inconsistent');
}
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const inDay = (time: number | null, start: number) => time !== null && count(time) && time >= start && time < start + day;

export function reviewTrial(plan: Trial) {
  requireTrial(plan.kind === 'simulation' || plan.kind === 'private');
  requireTrial(typeof plan.hostAlias === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(plan.hostAlias));
  requireTrial(count(plan.startMs) && plan.startMs % day === 0 && plan.startMs < 8_640_000_000_000_000 - 7*day);
  requireTrial(count(plan.restartMs) && plan.restartMs > plan.startMs && plan.restartMs < plan.startMs + 7*day);
  requireTrial(count(plan.maxBytes) && count(plan.maxRequests) && plan.maxBytes && plan.maxRequests);
  requireTrial(Array.isArray(plan.channels) && selection(['--run=' + plan.channels.join(',')]) &&
    plan.channels.every(c => Object.hasOwn(units,c)) && Array.isArray(plan.grants) &&
    plan.channels.length === plan.grants.length && plan.channels.every(c => plan.grants.includes(c)));
}

/** Evidence only. Never calls a provider or re-enables collection. */
export function reconcileTrial(plan: Trial, now = Date.now()) {
  reviewTrial(plan);
  const cutoffMs = plan.startMs + 7 * day - 1;
  requireTrial(plan.days.length === 7 && (plan.kind === 'simulation' || cutoffMs < now));
  let requests = 0, downtimeMs = 0, restarts = 0;
  const prior = new Map<Channel, ChannelDay>();
  const reports = plan.days.map((report, index) => {
    const start = report.startMs;
    requireTrial(start === plan.startMs + index * day && count(report.downtimeMs) && report.downtimeMs <= day
      && count(report.storageBytes) && report.storageBytes <= plan.maxBytes);
    downtimeMs += report.downtimeMs;
    if (report.rebootAt !== undefined) {
      requireTrial(inDay(report.rebootAt, start) && Math.abs(report.rebootAt-plan.restartMs) <= 900_000);
      restarts++;
    }
    requireTrial(report.results.length === plan.channels.length);
    const channels = plan.channels.map(source => {
      const row = report.results.find(r => r.source === source);
      requireTrial(row && typeof row.due === 'boolean' && ['checked','cached','failed','deferred','interrupted'].includes(row.status));
      const prev = prior.get(source);
      requireTrial([row.requests,row.before,row.reopened,row.additions,row.removed,row.lostGaps,row.recoverableGaps].every(count));
      requireTrial(row.additions <= row.reopened && row.removed <= row.before &&
        row.before - row.removed === row.reopened - row.additions);
      requireTrial(row.reportedAdded === null ? source === 'weekly' :
        count(row.reportedAdded) && row.additions === row.reportedAdded);
      requireTrial(!prev || row.before === prev.reopened);
      requireTrial(row.due || row.status === 'deferred');
      requireTrial(row.status !== 'deferred' || (row.requests === 0 && row.additions === 0 && row.removed === 0));
      for (const time of [row.lastAttempt, row.lastVerified]) {
        requireTrial(time === null || (count(time) && time < start + day));
      }
      if (row.requests) requireTrial(inDay(row.lastAttempt,start) && report.downtimeMs < day);
      if (prev?.lastAttempt != null) requireTrial(row.lastAttempt !== null && row.lastAttempt >= prev.lastAttempt);
      if (row.status === 'checked') {
        requireTrial(row.requests && inDay(row.lastVerified,start) && row.lastVerified! >= row.lastAttempt!);
      } else {
        requireTrial(prev ? row.lastVerified === prev.lastVerified :
          row.lastVerified === null || row.lastVerified < start);
      }
      requests += row.requests;
      requireTrial(requests <= plan.maxRequests);
      prior.set(source,row);
      return { source, unit: units[source], due: row.due, status: row.status, requests: row.requests,
        verified: row.status === 'checked', additions: row.additions, removed: row.removed, reopened: row.reopened,
        recoverable: row.recoverableGaps, lost: row.lostGaps };
    });
    return { date: new Date(start).toISOString().slice(0,10), hoursDown: report.downtimeMs/3_600_000,
      bytes: report.storageBytes, restarted: report.rebootAt !== undefined, channels };
  });
  requireTrial(restarts === 1);
  return { kind: plan.kind, days: reports.length, restarted: true, reconciled: true, cutoffMs,
    requests, downtimeMs, reports, collectionEnabled: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const file = process.argv[2];
    requireTrial(file && process.argv.length === 3);
    const stat = lstatSync(file);
    requireTrial(stat.isFile() && stat.nlink === 1 && stat.size <= 1_048_576 &&
      stat.uid === process.getuid?.() && !(stat.mode & 0o077));
    console.log(JSON.stringify(reconcileTrial(JSON.parse(readFileSync(file,'utf8')))));
  } catch {
    console.log(JSON.stringify({ reconciled: false, collectionEnabled: false }));
    process.exitCode = 2;
  }
}
