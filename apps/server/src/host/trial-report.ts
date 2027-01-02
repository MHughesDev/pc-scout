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
