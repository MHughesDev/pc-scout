// Offline review only. No worker, database writer or network entry point.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PART_CATEGORIES } from '@pc-scout/core';
import { createHash } from 'node:crypto';
const day = 86_400_000;
const periods = 30;
const purposes = {
  reference: 'published', stock: 'verified_active', settlement: 'payment_verified',
};
const dimensions = ['source', 'publisher', 'operator', 'endpoint', 'provider'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const need = condition => { if (!condition) throw Error('Missing or inconsistent private evidence'); };
function shape(row, fields) {
  need(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).length === fields.length && fields.every(key => Object.hasOwn(row, key)));
}

/** Opaque aliases are assigned under independent review. One endpoint can
 * have several adapters. A second adapter does not establish a new publisher. */
export function registry(sources) {
  need(Array.isArray(sources) && sources.length > 0 && sources.length <= 128);
  const rows = new Map(), operators = new Map(), routes = new Set();
  for (const row of sources) {
    shape(row, [...dimensions, 'purpose', 'region', 'approved']);
    for (const key of dimensions) {
      need(typeof row[key] === 'string' && new RegExp('^' + key + '-[1-9][0-9]{0,4}$').test(row[key]));
    }
    need(row.approved === true && typeof row.purpose === 'string' && Object.hasOwn(purposes, row.purpose) &&
      typeof row.region === 'string' && /^[A-Z]{2}$/.test(row.region));
    const route = [row.publisher, row.operator, row.endpoint, row.provider, row.purpose, row.region].join('/');
    need(!rows.has(row.source) && !routes.has(route));
    need(!operators.has(row.endpoint) || operators.get(row.endpoint) === row.operator);
    rows.set(row.source, row);
    routes.add(route);
    operators.set(row.endpoint, row.operator);
  }
  return rows;
}

function distinct(rows) {
  return Object.fromEntries(dimensions.map(key => [key, new Set(rows.map(r => r[key])).size]));
}

/** Each qualifying route needs its own checks with usable retained evidence
 * on different dates. Never pool two one-off routes to claim repetition. */
export function diversity(sources, reports) {
  const days = new Map([...sources.keys()].map(source => [source, new Set()]));
  for (const report of reports) {
    if (!report.measured) continue;
    for (const row of report.checks) {
      if (row.qualifies) days.get(row.source).add(report.date);
    }
  }
  const recurring = [...sources.values()].filter(r => days.get(r.source).size >= 2);
  const byPurpose = new Map();
  for (const row of recurring) {
    const key = row.region + '/' + row.purpose;
    if (!byPurpose.has(key)) byPurpose.set(key, []);
    byPurpose.get(key).push(row);
  }
  return { registered: distinct([...sources.values()]), recurring: distinct(recurring),
    recurringByMarket: [...byPurpose.values()].map(rows => ({
      region: rows[0].region, purpose: rows[0].purpose, ...distinct(rows),
    })),
    eligibleDays: [...days].map(([source, dates]) => ({ source, days: dates.size })),
  };
}

const inventory = ['products', 'listings', 'observations'];
const units = [...inventory, 'reference_rows', 'settled_sales'];
const utc = time => new Date(time).toISOString().slice(0, 10);
const total = (a, b) => { need(count(a + b)); return a + b; };

// Verify the ordered PC-163 summary digest before accepting any boundary.
// The disk sample may have its own clock. It never dates retained populations.
function snapshot(report, boundary, at) {
  shape(boundary, ['frozenFromMs', 'frozenUntilMs', 'reference_rows', 'settled_sales']);
  shape(report, ['manifest', 'metrics']);
  const { manifest, metrics } = report;
  shape(manifest, ['version', 'asOfMs', 'storageMs', 'mixedTime', 'scope', 'provider', 'category',
    'excluded', 'count', 'omitted', 'revision']);
  const { count: size, omitted, revision, ...metadata } = manifest;
  need(metadata.version === 'pc-scout.health.v1' && metadata.scope === 'summary' &&
    metadata.provider === '' && metadata.category === '' && omitted === 0 &&
    Array.isArray(metrics) && metrics.length === size && size <= 50_000);
  const time = metadata.asOfMs;
  need([boundary.frozenFromMs, time, boundary.frozenUntilMs, boundary.reference_rows, boundary.settled_sales].every(count));
  need(boundary.frozenFromMs <= Math.min(at, time) && boundary.frozenUntilMs >= Math.max(at, time) &&
    boundary.frozenUntilMs - boundary.frozenFromMs <= 300_000);
  const digest = createHash('sha256').update(JSON.stringify(metadata));
  const values = { reference_rows: boundary.reference_rows, settled_sales: boundary.settled_sales };
  for (const row of metrics) {
    digest.update(JSON.stringify(row) + '\n');
    for (const unit of inventory) if (row.metric === 'retained.' + unit) {
      need(!Object.hasOwn(values, unit) && row.unit === 'count' && row.dimension === '' && row.key === '' && count(row.value));
      values[unit] = row.value;
    }
  }
  need(digest.update(String(omitted)).digest('hex') === revision && inventory.every(unit => count(values[unit])));
  return values;
}

export function period(plan, load, now = Date.now()) {
  shape(plan, ['kind', 'hostAlias', 'approved', 'startMs', 'maxRequests', 'maxBytes', 'target', 'sources', 'boundaries', 'days']);
  const { startMs, maxRequests, maxBytes, target } = plan;
  need(plan.kind === 'private-operations-v1' && plan.approved === true && typeof plan.hostAlias === 'string'
    && /^host-[1-9][0-9]{0,4}$/.test(plan.hostAlias));
  need(count(startMs) && startMs % day === 0 && startMs + periods * day <= now);
  need(count(maxRequests) && maxRequests > 0 && count(maxBytes) && maxBytes > 0);
  shape(target, ['unit', 'organic']);
  need(units.includes(target.unit) && count(target.organic) && target.organic > 0);
  const sources = registry(plan.sources);
  need(Array.isArray(plan.boundaries) && plan.boundaries.length === periods + 1 &&
    Array.isArray(plan.days) && plan.days.length === periods);
  const snapshots = plan.boundaries.map((boundary, i) => {
    const at = startMs + i * day;
    if (boundary === null) return null;
    need(boundary.frozenUntilMs <= now);
    return snapshot(load(utc(at)), boundary, at);
  });
  let knownRequests = 0, peakBytes = 0, completeBudget = true;
  const days = plan.days.map((entry, i) => {
    const date = utc(startMs + i * day);
    shape(entry, ['date', 'gap', 'requests', 'peakBytes', 'checks', 'flows']);
    need(entry.date === date && Array.isArray(entry.checks) && Array.isArray(entry.flows));
    need(entry.requests === null || count(entry.requests));
    need(entry.peakBytes === null || (count(entry.peakBytes) && entry.peakBytes > 0));
    if (entry.requests === null || entry.peakBytes === null) completeBudget = false;
    knownRequests = total(knownRequests, entry.requests ?? 0);
    peakBytes = Math.max(peakBytes, entry.peakBytes ?? 0);
    need(knownRequests <= maxRequests && peakBytes <= maxBytes);
    const before = snapshots[i], after = snapshots[i + 1];
    const net = before && after ? Object.fromEntries(units.map(unit => [unit, after[unit] - before[unit]])) : null;
    if (entry.gap !== null) {
      need(['snapshot', 'interrupted', 'permission', 'incomplete'].includes(entry.gap) &&
        entry.checks.length === 0 && entry.flows.length === 0);
      return { date, measured: false, gap: entry.gap, net };
    }
    need(before && after && count(entry.requests) && count(entry.peakBytes));
    return { date, measured: true, before, after, net };
  });
  return { sources, snapshots, days, budget: { maxRequests, maxBytes, knownRequests,
    peakBytes: peakBytes || null, completeBudget } };
}

const version = 'pc-scout.growth.v1';
const categories = new Set([...PART_CATEGORIES, 'pc', 'unknown']);
const usableUnits = { stock: 'listings', reference: 'reference_rows', settlement: 'settled_sales' };
const changes = ['organic', 'backfill', 'revisions', 'duplicates', 'erasures', 'losses'];
const fields = ['before', 'after', 'incoming', ...changes];
const empty = keys => Object.fromEntries(keys.map(key => [key, 0]));
const counters = () => Object.fromEntries(units.map(key => [key, empty(fields)]));
const ratio = (requests, denominator) => denominator ? requests / denominator : null;
function unitReport(values, requests) {
  return Object.fromEntries(units.map(unit => {
    const { before, after, incoming, ...flow } = values[unit];
    return [unit, { ...flow, net: after - before, requestsPerOrganic: ratio(requests, flow.organic),
      requestsPerAddition: ratio(requests, flow.organic + flow.backfill) }];
  }));
}

function outcomes(entry, routes, start) {
  need(entry.checks.length === routes.size);
  const checks = new Map();
  let requests = 0;
  for (const row of entry.checks) {
    shape(row, ['source', 'result', 'finishedMs', 'requests', 'usable']);
    const route = routes.get(row.source);
    need(route && !checks.has(row.source) && count(row.requests) && count(row.usable));
    const qualifies = row.result === purposes[route.purpose];
    need(qualifies || ['empty', 'failed', 'not_due', 'cached', 'interrupted'].includes(row.result));
    if (row.result === 'not_due') need(row.finishedMs === null && !row.requests);
    else need(count(row.finishedMs) && row.finishedMs >= start && row.finishedMs < start + day);
    need(qualifies ? row.requests > 0 && row.usable > 0 : row.usable === 0);
    requests = total(requests, row.requests);
    checks.set(row.source, { source: row.source, result: row.result, requests: row.requests, usable: row.usable, qualifies });
  }
  need(requests === entry.requests);
  return checks;
}

/** Use stable first attribution for the full period. Corrections to a known
 * key are revisions. A duplicate never increases the retained population. */
export function retainedGrowth(plan, load, now = Date.now()) {
  const { sources, days, budget } = period(plan, load, now);
  let previous = new Map(), daysMeetingTarget = 0, measuredRequests = 0;
  const summary = counters();
  const reports = days.map((window, index) => {
    const entry = plan.days[index];
    if (!window.measured) {
      previous = null;
      return { ...window, requests: entry.requests, peakBytes: entry.peakBytes };
    }
    const checks = outcomes(entry, sources, plan.startMs + index * day);
    const daily = counters(), keys = new Map(), usable = new Map();
    need(entry.flows.length <= 512);
    const flows = entry.flows.map(row => {
      shape(row, ['source', 'category', 'unit', ...fields]);
      const { source, category, unit, before, after, incoming, organic, backfill, revisions, duplicates, erasures, losses } = row;
      const route = sources.get(source);
      need(route && categories.has(category) && units.includes(unit) && fields.every(key => count(row[key])));
      need(inventory.includes(unit) || usableUnits[route.purpose] === unit);
      const key = [source, category, unit].join('/');
      need(!keys.has(key));
      if (index && previous !== null) need((previous.get(key) ?? 0) === before);
      keys.set(key, after);
      need(incoming === total(total(organic, backfill), total(revisions, duplicates)));
      need(total(total(erasures, losses), revisions) <= before &&
        total(before - erasures - losses, total(organic, backfill)) === after);
      need(!organic || checks.get(source).qualifies);
      if (usableUnits[route.purpose] === unit) usable.set(source, total(usable.get(source) ?? 0, after));
      for (const name of fields) {
        daily[unit][name] = total(daily[unit][name], row[name]);
        summary[unit][name] = total(summary[unit][name], row[name]);
      }
      return { ...row, region: route.region, purpose: route.purpose, net: after - before };
    });
    if (previous) for (const [key, before] of previous) need(!before || keys.has(key));
    previous = keys;
    for (const check of checks.values()) need(check.usable <= (usable.get(check.source) ?? 0));
    for (const unit of units) {
      need(window.before[unit] === daily[unit].before && window.after[unit] === daily[unit].after);
    }
    const met = daily[plan.target.unit].organic >= plan.target.organic;
    if (met) daysMeetingTarget++;
    measuredRequests = total(measuredRequests, entry.requests);
    return { ...window, requests: entry.requests, peakBytes: entry.peakBytes, met,
      totals: unitReport(daily, entry.requests), checks: [...checks.values()], flows };
  });
  const measuredDays = reports.filter(report => report.measured).length;
  const status = measuredDays === periods && budget.completeBudget &&
    units.every(unit => summary[unit].losses === 0) ? 'review' : 'hold';
  return { version, status, startMs: plan.startMs, endMs: plan.startMs + periods * day, collectionEnabled: false,
    measuredDays, gapDays: periods - measuredDays, target: plan.target, daysMeetingTarget, budget,
    diversity: diversity(sources, reports), totals: unitReport(summary, measuredRequests), days: reports };
}

export function readPrivate(root) {
  need(typeof root === 'string' && root === resolve(root) && realpathSync(root) === root);
  const owner = stat => stat.uid === process.getuid?.() && !(stat.mode & 0o077);
  const dir = lstatSync(root);
  need(dir.isDirectory() && owner(dir));
  let remaining = 256 * 1024 * 1024;
  const read = name => {
    const fd = openSync(join(root, name + '.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      need(stat.isFile() && owner(stat) && stat.nlink === 1 && stat.size > 0 &&
        stat.size <= Math.min(remaining, 16 * 1024 * 1024));
      remaining -= stat.size;
      const bytes = Buffer.alloc(stat.size + 1);
      const n = readSync(fd, bytes);
      need(n === stat.size);
      return JSON.parse(bytes.toString('utf8', 0, n));
    } finally { closeSync(fd); }
  };
  return retainedGrowth(read('growth'), read);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    need(process.argv.length === 3);
    const report = readPrivate(process.argv[2]);
    console.log(JSON.stringify(report));
    if (report.status === 'hold') process.exitCode = 1;
  } catch {
    console.log(JSON.stringify({ version, status: 'hold', collectionEnabled: false }));
    process.exitCode = 2;
  }
}
