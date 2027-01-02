import type { DatabaseSync } from 'node:sqlite';
import { communityProviders } from '@pc-scout/providers';
import { checkOpen, seal } from '../archive-guard.js';
import { forgetOffer } from '../maintenance.js';

const scopes = new Set(communityProviders.map(p => p.definition.id));
type Removal = { provider: string; post: string; receivedMs: number; dueMs: number };
type Controls = {
  action: 'apply-authorized-removals';
  /** Called synchronously with writers and search sessions offline. */
  purgeCopies: (provider: string, post: string) => boolean;
};

function parse(input: unknown, now: number) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 250 || !Number.isSafeInteger(now) || now < 0)
    throw Error('Invalid removal batch or clock');
  const unique = new Map<string, Removal>();
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 4)
      throw Error('Invalid removal fields');
    const { provider, post, receivedMs, dueMs } = item;
    if (typeof provider !== 'string' || !scopes.has(provider) || typeof post !== 'string' || !/^[a-z0-9]{1,20}$/.test(post) ||
        !Number.isSafeInteger(receivedMs) || receivedMs < 0 || receivedMs > now ||
        !Number.isSafeInteger(dueMs) || dueMs < receivedMs) throw Error('Invalid removal scope or deadline');
    const key = provider + ':' + post;
    const prior = unique.get(key);
    unique.set(key, { provider, post, receivedMs:Math.min(receivedMs, prior?.receivedMs ?? receivedMs),
      dueMs:Math.min(dueMs, prior?.dueMs ?? dueMs) });
  }
  return [...unique.values()].sort((a,b) => a.dueMs - b.dueMs);
}

/**
 * Caller authenticates the notice and derives deadlines from its account agreement.
 * Preview by default. The archive authority protects each individual erasure across
 * recovery. Cache/backup invalidation is a mandatory separate operation on apply.
 */
export function communityRemovals(db: DatabaseSync, notices: unknown, now: number, controls?: Controls) {
  const queue = parse(notices, now);
  const apply = controls?.action === 'apply-authorized-removals';
  if (controls !== undefined && (!apply || typeof controls.purgeCopies !== 'function'))
    throw Error('Invalid removal controls');
  if (apply && (!seal(db) || db.prepare('PRAGMA foreign_keys').get()?.foreign_keys !== 1))
    throw Error('Removal requires an enrolled inventory with cascades');
  checkOpen(db);
  const select = db.prepare('SELECT id,latest FROM offers WHERE provider=? AND external_id=?');
  const report = { selected:queue.length, duplicates:(notices as unknown[]).length - queue.length,
    removed:0, alreadyAbsent:0, observations:0, blocked:0, pending:0, overdue:0, oldestOutstandingMs:null as number|null };
  function outstanding(row: Removal) {
    if (row.dueMs <= now) report.overdue++;
    report.oldestOutstandingMs = Math.min(report.oldestOutstandingMs ?? row.receivedMs, row.receivedMs);
  }
  for (const row of queue) {
    const { provider, post } = row;
    const current = select.get(provider, post);
    if (!apply) {
      if (current) report.pending++;
      else report.alreadyAbsent++;
      // Even an absent local row can have a cached copy.
      outstanding(row);
      continue;
    }
    if (controls.purgeCopies(provider, post) !== true) {
      report.blocked++;
      outstanding(row);
      continue;
    }
    if (!current) {
      if (select.get(provider,post)) throw Error('Post appeared during removal');
      report.alreadyAbsent++;
      continue;
    }
    const result = forgetOffer(db, Number(current.id), Number(current.latest), () => {
      const locked = select.get(provider,post);
      if (!locked || locked.id !== current.id || locked.latest !== current.latest)
        throw Error('Community observation changed');
    });
    if (select.get(provider,post)) throw Error('Post remained after removal');
    report.removed++;
    report.observations += result.samples;
  }
  return { ...report, unresolved:apply ? report.blocked : report.selected };
}
