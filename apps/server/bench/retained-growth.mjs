// Offline review only. No worker, database writer or network entry point.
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
    need(row.approved === true && Object.hasOwn(purposes, row.purpose) &&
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
