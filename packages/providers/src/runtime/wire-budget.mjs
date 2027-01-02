// Native ESM is also used by the standalone weekly publication command.
const channels = ['interactive', 'scheduled', 'publication'];
const label = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(value);

export function wireIdentity(channel, provider, url) {
  const target = new URL(url);
  if (!channels.includes(channel) || !label(provider) || target.protocol !== 'https:' ||
      target.username || target.password || target.port || target.hostname.endsWith('.')) {
    throw Error('Unknown request scope');
  }
  return { channel, provider, host: target.hostname };
}

// An explicit route maps a logical provider and HTTPS authority to a local
// grant label. Neither credentials nor query strings participate in the key.
export function checkedPolicy(policy) {
  const { routes, limits } = policy;
  const caps = ['global', 'provider', 'host', 'grant'];
  if (!Array.isArray(routes) || !routes.length || routes.length > 4096 ||
      !caps.every(key => Number.isSafeInteger(limits?.[key]) && limits[key] > 0 && limits[key] <= 10000)) {
    throw Error('Invalid hourly request policy');
  }
  const seen = new Set();
  const rules = routes.map(({ provider, host, grant, channels: enabled }) => {
    const key = provider + ':' + host;
    if (!label(provider) || !label(grant) || typeof host !== 'string' || host.length > 253 ||
        !/^[a-z0-9.-]+$/.test(host) || seen.has(key) ||
        !Array.isArray(enabled) || !enabled.length || !enabled.every(channel => channels.includes(channel)) ||
        wireIdentity(enabled[0], provider, 'https://' + host).host !== host) throw Error('Invalid request route');
    seen.add(key);
    return { provider, host, grant, channels: [...new Set(enabled)] };
  });
  return { routes: rules, limits: Object.fromEntries(caps.map(key => [key, limits[key]])) };
}

export function grantFor(policy, identity) {
  return policy.routes.find(route => route.provider === identity.provider && route.host === identity.host &&
    route.channels.includes(identity.channel))?.grant;
}

import { closeSync, lstatSync, openSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const hour = 3_600_000;
const dimensions = ['provider', 'host', 'grant_id'];
function location(path) {
  if (!isAbsolute(path) || /^[/\\]{2}/.test(path) || /-(shm|wal|journal)$/i.test(path))
    throw Error('Expected an absolute local budget file');
}

function access(path, action) {
  location(path);
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 ||
      (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))) throw Error('Unsafe budget file');
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
    const result = action(db);
    db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

// The only initializer. An inaccessible or missing store during collection
// cannot silently initialize another hour of quota.
export function initializeBudget(path, input) {
  location(path);
  const policy = checkedPolicy(input);
  closeSync(openSync(path, 'wx', 0o600));
  access(path, db => {
    db.exec(`
      CREATE TABLE budget_rules(id INTEGER PRIMARY KEY CHECK(id=1), policy TEXT NOT NULL,
        clock INTEGER NOT NULL) STRICT;
      CREATE TABLE budget_slots(token TEXT PRIMARY KEY, provider TEXT NOT NULL, host TEXT NOT NULL,
        grant_id TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL, dispatched INTEGER NOT NULL) STRICT;
      CREATE INDEX budget_time ON budget_slots(at);
      CREATE INDEX budget_provider ON budget_slots(provider, at);
      CREATE INDEX budget_host ON budget_slots(host, at);
      CREATE INDEX budget_grant ON budget_slots(grant_id, at);
      CREATE TABLE budget_counts(channel TEXT NOT NULL, scope TEXT NOT NULL, outcome TEXT NOT NULL,
        n INTEGER NOT NULL, PRIMARY KEY(channel,scope,outcome)) STRICT;
    `);
    db.prepare('INSERT INTO budget_rules VALUES(1,?,0)').run(JSON.stringify(policy));
  });
}

function count(db, channel, scope, outcome) {
  db.prepare(`INSERT INTO budget_counts VALUES(?,?,?,1)
    ON CONFLICT(channel,scope,outcome) DO UPDATE SET n=n+1`).run(channel, scope, outcome);
}

export function budgetReport(path) {
  return access(path, db => db.prepare('SELECT * FROM budget_counts ORDER BY channel,scope,outcome').all());
}

export class BudgetDenied extends Error {
  constructor(until = 0) {
    super('Shared request budget unavailable');
    this.until = until;
  }
}

function clock(db, now) {
  const row = db.prepare('SELECT policy,clock FROM budget_rules WHERE id=1').get();
  const at = now();
  if (!Number.isSafeInteger(at) || at < row.clock) throw new BudgetDenied();
  db.prepare('UPDATE budget_rules SET clock=?').run(at);
  return { policy: checkedPolicy(JSON.parse(row.policy)), at };
}

export function reserveWire(path, identity, now = Date.now) {
  const { provider, host, channel } = identity;
  return access(path, db => {
    const { policy, at } = clock(db, now);
    const grant_id = grantFor(policy, identity);
    if (!grant_id) {
      count(db, channel, 'route', 'denied');
      return { until: 0 };
    }
    const keys = { provider, host, grant_id };
    db.prepare('DELETE FROM budget_slots WHERE at<=?').run(at - hour);
    let until = 0;
    // Each scope includes both dispatches and reservations abandoned before
    // dispatch. Channels deliberately do not partition these rolling limits.
    for (const key of ['global', ...dimensions]) {
      const cap = policy.limits[key === 'grant_id' ? 'grant' : key];
      const row = key === 'global'
        ? db.prepare('SELECT at FROM budget_slots ORDER BY at DESC LIMIT 1 OFFSET ?').get(cap - 1)
        : db.prepare('SELECT at FROM budget_slots WHERE ' + key + '=? ORDER BY at DESC LIMIT 1 OFFSET ?')
          .get(keys[key], cap - 1);
      if (row) {
        count(db, channel, key, 'deferred');
        until = Math.max(until, row.at + hour);
      }
    }
    if (until) return { until };
    const token = randomUUID();
    db.prepare('INSERT INTO budget_slots VALUES(?,?,?,?,?,?,0)').run(token, provider, host, grant_id, channel, at);
    count(db, channel, 'all', 'reserved');
    return { token, keys };
  });
}

export function budgetDispatch(path, identity, signal, send, now = Date.now) {
  signal?.throwIfAborted();
  try {
    const receipt = reserveWire(path, identity, now);
    if (!receipt.token) throw new BudgetDenied(receipt.until);
    access(path, db => {
      const { at, policy } = clock(db, now);
      signal?.throwIfAborted();
      if (grantFor(policy, identity) !== receipt.keys.grant_id ||
          !db.prepare('UPDATE budget_slots SET dispatched=1 WHERE token=? AND dispatched=0 AND at>?')
            .run(receipt.token, at - hour).changes) throw new BudgetDenied();
      count(db, identity.channel, 'all', 'dispatched');
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof BudgetDenied ? error : new BudgetDenied();
  }
  return send();
}

export function publicationRequest(provider, url, init, request, now = Date.now) {
  const path = process.env.PC_SCOUT_BUDGET_DB;
  if (path === undefined) return request(url, init);
  return budgetDispatch(path, wireIdentity('publication', provider, String(url)), init?.signal,
    () => request(url, { ...init, redirect: 'error' }), now);
}
