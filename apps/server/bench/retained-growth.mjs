// Offline review only. No worker, database writer or network entry point.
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
