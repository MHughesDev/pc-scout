import { dirname, isAbsolute, resolve } from 'node:path';
import { selection } from '../market/acquire.js';
import { requestLimits } from '../saved/queue.js';

export type HostProfile = {
  root: string;
  reserveBytes: number;
  channels: string[];
  grants: string[];
} & ({ family: 'publication' } | { family: 'saved'; database: string; witness?: string });

class Refusal extends Error {}
function requireHost(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Refusal(reason);
}
function local(path: unknown): path is string {
  return typeof path === 'string' && isAbsolute(path) && resolve(path) === path &&
    !/^[\\/]{2}|[\x00-\x1f]/.test(path) && dirname(path) !== path;
}

// An explicit channel grant covers repeated checks and local retention.
// Source-specific permission, saved consent and request guards still apply.
export function profile(input: unknown, env = process.env): HostProfile {
  requireHost(input && typeof input === 'object', 'invalid_profile');
  const p = input as HostProfile;
  const saved = p.family === 'saved';
  const keys = ['family', 'root', 'reserveBytes', 'channels', 'grants', ...(saved ? ['database', 'witness'] : [])];
  requireHost((saved || p.family === 'publication') && Object.keys(p).every(k => keys.includes(k))
    && local(p.root) && Number.isSafeInteger(p.reserveBytes) && p.reserveBytes > 0, 'invalid_profile');
  requireHost(Array.isArray(p.channels) && p.channels.length && p.channels.every(c => typeof c === 'string' && /^[a-z]+$/.test(c))
    && (saved ? p.channels.length === 1 && p.channels[0] === 'schedules' : selection(['--run=' + p.channels.join(',')])),
    'invalid_channels');
  requireHost(Array.isArray(p.grants) && p.grants.length === p.channels.length &&
    p.channels.every(c => p.grants.includes(c)), 'missing_grant');
  requireHost(!Object.entries(env).some(([k, v]) => /^PC_SCOUT_.*_AUTO$/.test(k) && v === '1'), 'conflicting_automation');
  if (p.family === 'saved') {
    requireHost(local(p.database) && dirname(p.database) === p.root &&
      (p.witness === undefined || (local(p.witness) && !p.witness.startsWith(p.root + '/'))), 'invalid_paths');
    requireHost(env.PC_SCOUT_MODE === 'live' && env.PC_SCOUT_SCHEDULED === '1', 'collection_disabled');
    requireHost((!env.PC_SCOUT_DB || env.PC_SCOUT_DB === p.database)
      && env.PC_SCOUT_ARCHIVE_WITNESS === p.witness, 'conflicting_path');
    try { requestLimits(env); } catch { throw new Refusal('invalid_limits'); }
  } else {
    requireHost(env.PC_SCOUT_SCHEDULED !== '1' &&
      (!env.PC_SCOUT_MARKET_DIR || env.PC_SCOUT_MARKET_DIR === p.root), 'conflicting_path');
  }
  return p;
}
