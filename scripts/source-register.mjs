// Offline research inventory. No HTTP client, provider imports or access-grant output.
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const states = ['needs_credentials', 'needs_grant', 'disabled', 'fixture_only', 'file_only', 'unprobed'];
const licenses = ['CC-BY-4.0', 'MIT', 'CC0-1.0', 'CC-BY-SA-4.0'];

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function date(value) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value), 'Invalid UTC date');
  return value;
}

function nonempty(row, fields) {
  for (const name of fields) {
    check(typeof row[name] === 'string' && row[name].trim().length > 0, 'Missing ' + name);
  }
}

function auditPath(name) {
  check(/^[A-Z_]+$/.test(name) && existsSync(new URL('docs/' + name + '.md', root)), 'Missing audit');
  return 'docs/' + name + '.md';
}

export function reconcile(snapshot, doctor) {
  date(snapshot.reviewed);
  check(/^[a-f0-9]{40}$/.test(snapshot.revision), 'Missing reference revision');
  const ids = new Map();
  for (const group of snapshot.groups) {
    nonempty(group, ['state','blocker','next','audit']);
    const audit = auditPath(group.audit);
    check(states.includes(group.state) && Array.isArray(group.ids) && group.ids.length, 'Invalid provider group');
    for (const id of group.ids) {
      check(/^[a-z0-9-]+$/.test(id) && !ids.has(id), 'Invalid or duplicate provider');
      ids.set(id, { id, state: group.state, audit, blocker: group.blocker, next: group.next });
    }
  }
  check(ids.size > 0, 'Empty registry');
  let comparison = null;
  if (doctor !== undefined) {
    check(doctor?.mode === 'fixtures' && doctor.targeted === false && Array.isArray(doctor.rows),
      'Expected complete fixture-mode sources:check JSON');
    const seen = new Set();
    const changed = [];
    let unknown = 0;
    // Do not echo settings, free text, or unreviewed input labels.
    for (const row of doctor.rows) {
      check(typeof row?.id === 'string' && !seen.has(row.id) && typeof row.state === 'string',
        'Invalid or duplicate diagnostic row');
      seen.add(row.id);
      const expected = ids.get(row.id);
      if (!expected) unknown++;
      else if (expected.state !== row.state) changed.push(expected.id);
    }
    const missing = [...ids.keys()].filter(id => !seen.has(id));
    comparison = { matched: !unknown && !changed.length && !missing.length, unknown, changed, missing };
  }
  const providers = [...ids.values()];
  const totals = Object.fromEntries(states.map(state => [state, providers.filter(p => p.state === state).length]));
  return { revision: snapshot.revision, reviewed: snapshot.reviewed, totals, providers, comparison };
}

function address(value) {
  check(typeof value === 'string' && value.startsWith('https://') && URL.canParse(value),
    'Expected a public HTTPS reference');
  const url = new URL(value);
  check(!url.username && !url.password && !url.search && !url.hash, 'Use an unqualified public URL');
  const key = url.origin + url.pathname.replace(/\/+$/, '');
  return url.hostname === 'github.com' ? key.toLowerCase() : key;
}

// One canonical entry per publication. Secondary distributions never earn their own ranks.
export function review({ integrated, leads }, asOf) {
  date(asOf);
  const origins = new Set();
  const ids = new Set();
  let mirrors = 0;
  function reserve({ original, copies = [], id }) {
    check(typeof id === 'string' && /^[a-z0-9-]+$/.test(id) && !ids.has(id), 'Invalid or duplicate publication');
    ids.add(id);
    check(Array.isArray(copies), 'Invalid distributions');
    for (const ref of [original, ...copies]) {
      const key = address(ref);
      check(!origins.has(key), 'Repeated origin or mirror. Reconcile publishers before ranking.');
      origins.add(key);
    }
    mirrors += copies.length;
  }
  for (const source of integrated) {
    reserve(source);
    auditPath(source.audit);
  }
  const ranked = leads.map((row, index) => {
    reserve(row);
    nonempty(row, ['family','publisher','unit','sample','attribution','method','next']);
    for (const field of ['yield','reliability','effort','cost']) {
      check(['high','medium','low','unknown'].includes(row[field]), 'Invalid assessment of ' + field);
    }
    check(['clear','uncertain'].includes(row.ownership), 'Missing ownership assessment');
    const reviewed = date(row.reviewed), expires = date(row.expires);
    check(expires > reviewed, 'Review expiry must follow the review');
    const blockers = [];
    if (row.ownership !== 'clear') blockers.push('ambiguous-owner');
    if (row.rightsEvidence) address(row.rightsEvidence);
    if (!licenses.includes(row.license) || !row.rightsEvidence) blockers.push('unresolved-rights');
    if (reviewed > asOf || expires <= asOf) blockers.push('outside-review-window');
    return { ...row, rank: index + 1, blockers, disposition: blockers.length ? 'hold' : 'review-scope' };
  });
  return {
    asOf, originals: integrated.length + ranked.length, integrated: integrated.length,
    mirrors, leads: ranked.length, families: new Set(ranked.map(r => r.family)).size,
    rightsGaps: ranked.filter(r => r.blockers.some(b => b !== 'outside-review-window')).length,
    staleOrFuture: ranked.filter(r => r.blockers.includes('outside-review-window')).length,
    ranked,
  };
}

function main(args) {
  const options = new Set(args);
  let asOf = new Date().toISOString().slice(0,10);
  for (const arg of options) {
    if (arg.startsWith('--as-of=')) asOf = date(arg.slice(8));
    else check(['--doctor-stdin','--json'].includes(arg), 'Unknown option');
  }
  check(options.size === args.length && args.filter(a => a.startsWith('--as-of=')).length <= 1, 'Repeated option');
  const load = name => JSON.parse(readFileSync(new URL('research/sources/' + name + '.json', root), 'utf8'));
  const doctor = options.has('--doctor-stdin') ? JSON.parse(readFileSync(0, 'utf8')) : undefined;
  const registry = reconcile(load('providers'), doctor);
  const research = review(load('publications'), asOf);
  if (options.has('--json')) console.log(JSON.stringify({ registry, research }, null, 2));
  else {
    console.log('Offline access audit', registry.reviewed, registry.providers.length, 'registered IDs');
    console.log('Registry comparison', registry.comparison ?? 'not requested');
    const { ranked, ...totals } = research;
    console.log('Research only. All access requires separate review.', totals);
    for (const row of ranked) console.log(row.rank, row.id, row.disposition, ...row.blockers);
  }
  if (registry.comparison?.matched === false) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof SyntaxError || error instanceof TypeError ? 'Malformed register or diagnostic JSON' : error.message);
    process.exitCode = 2;
  }
}
