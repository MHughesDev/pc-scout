import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { packWeek, weekOf } from './release.mjs';
import { withWeeklyPolicy } from './weekly-request.mjs';
import { publication, sites } from './publication.mjs';

const updateLimit = 26;
const bundle = fileURLToPath(new URL('./data/', import.meta.url));
export const directory = () => process.env.PC_SCOUT_MARKET_DIR || join(homedir(), '.pc-scout', 'market');
const isWeek = /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/;

// Sidecar context applies only to these exact compiled releases. A downloaded
// revision always gets its own context directly from its original documents.
function packagedWeek(file) {
  const week = JSON.parse(readFileSync(join(bundle, file), 'utf8'));
  const { digest, rows } = JSON.parse(readFileSync(join(bundle, 'context', file), 'utf8'));
  if (rows.length !== week.rows.length ||
      digest !== createHash('sha256').update(JSON.stringify([week, rows])).digest('hex')) {
    throw new Error('Mismatched market context');
  }
  const depth = {};
  for (const [id, shops, model, launchCents, listCents, low30, high30, stocked30, daysAtClose] of rows) {
    depth[id] = { shops, model, launchCents, listCents, low30, high30, stocked30, daysAtClose };
  }
  return { ...week, depth };
}

function checked(documents, revision) {
  const result = packWeek(documents, revision);
  if (result.feeds.length !== sites(result.week).length ||
      !sites(result.week).every(name => result.feeds.some(f => f.site === name + '.live'))) {
    throw new Error('Incomplete price week');
  }
  return result;
}

function checkRecency(candidate, current) {
  if (!current) return;
  for (const old of current.feeds) {
    const next = candidate.feeds.find(f => f.site === old.site);
    if (!next || Date.parse(next.generated) < Date.parse(old.generated)) throw new Error('Older price publication');
  }
  if (candidate.feeds.every((next, i) => next.generated === current.feeds[i]?.generated) &&
      !isDeepStrictEqual({ ...candidate, revision: current.revision }, current)) {
    throw new Error('Conflicting price publication at the same timestamp');
  }
}

/** Explicit CLI only. No user queries, credentials, redirects or arbitrary hosts. */
export async function refreshWeek({ week, revision, folder = directory(), request = fetch, now = Date.now } = {}) {
  if (week !== undefined && (typeof week !== 'string' || !isWeek.test(week) || week < '2026-W41')) throw new Error('Expected YYYY-Www');
  return withWeeklyPolicy(folder, request, now, async read => {
    const deadline = AbortSignal.timeout(60_000);
    const repo = await publication(revision, read, deadline);
    return install(repo, await repo.manifest(week), folder, deadline);
  });
}

// Reconstruct the work list from the validated local files. Each completed week
// is its own checkpoint if a later download fails or the process is stopped.
export async function catchUp({ revision, folder = directory(), request = fetch, signal, onInstalled, now = Date.now } = {}) {
  signal?.throwIfAborted();
  return withWeeklyPolicy(folder, request, now, read => checkWeeks(revision, folder, read, signal, onInstalled));
}

async function checkWeeks(revision, folder, request, signal, onInstalled) {
  const timeout = AbortSignal.timeout(120_000);
  const deadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
  deadline.throwIfAborted();
  const repo = await publication(revision, request, deadline);
  const latest = await repo.manifest();
  const { weeks } = loadWeeks(folder);
  const newest = weeks.at(-1);
  if (!revision && (latest.week < newest.week || (latest.week === newest.week &&
      newest.feeds.some(feed => Date.parse(feed.generated) > Date.parse(latest.generated))))) {
    throw new Error('Older latest price publication');
  }
  const existing = new Map(weeks.map(w => [w.week, w]));
  const due = [];
  for (let offset = 0; offset < updateLimit; offset++) {
    const week = weekOf(Date.parse(latest.from) - offset * 7 * 86_400_000);
    if (week < '2026-W41') break;
    const local = existing.get(week);
    if (!local || (offset === 0 && local.feeds.some(f => Date.parse(f.generated) < Date.parse(latest.generated)))) {
      due.push(week);
    }
  }
  const installed = [];
  let completed = 0;
  for (const week of due.slice(0, 3)) {
    try {
      const manifest = week === latest.week ? latest : await repo.manifest(week);
      const result = await install(repo, manifest, folder, deadline);
      if (result.changed) installed.push(result);
      completed++;
      onInstalled?.(installed.length, due.length - completed);
    } catch (cause) {
      throw new Error('Could not install ' + week + '. Completed weeks kept: ' +
        (installed.map(w => w.week).join(', ') || 'none'), { cause });
    }
  }
  return { revision: repo.revision, latest: latest.week, installed, remaining: due.slice(completed) };
}

// Measure source product-day keys, separately from the number of incoming rows.
function compareDays(previous, candidate) {
  const points = week => {
    const values = new Map();
    for (const row of week?.rows ?? []) row[9].forEach(([amount], day) => {
      if (amount !== null) values.set(row[0] + '/' + day, amount);
    });
    return values;
  };
  const old = points(previous);
  let added = 0, corrected = 0, unchanged = 0;
  for (const [key, value] of points(candidate)) {
    if (!old.has(key)) added++;
    else if (old.get(key) === value) unchanged++;
    else corrected++;
    old.delete(key);
  }
  return { added, corrected, unchanged, withdrawn: old.size };
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// An interrupted copy is never published. A repeated archive write must agree
// byte-for-byte with the earlier saved edition before replacing its active file.
function preserve(folder, week, bytes) {
  const target = join(folder, '.prior-' + week + '-' + digest(bytes) + '.json');
  if (existsSync(target)) {
    const st = lstatSync(target);
    if (!st.isFile() || st.size !== bytes.length || !readFileSync(target).equals(bytes))
      throw Error('Prior edition mismatch');
    return;
  }
  const temp = join(folder, '.prior-pending-' + randomUUID());
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, target);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

async function install(repo, manifest, folder, signal, expected) {
  const ref = repo.revision;
  const documents = await repo.download(manifest);
  signal?.throwIfAborted();
  const result = checked(documents, ref);
  // Keep full upstream releases so customized or damaged inputs are revalidated
  // on reload exactly as they are on first installation.
  const data = JSON.stringify({ revision: ref, documents });
  if (Buffer.byteLength(data) > 5_000_000) throw new Error('Week exceeds local storage budget');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = result.week + '.json';
  const target = join(folder, file);
  const stage = join(folder, '.pending-' + randomUUID());
  // Use an OS-backed SQLite writer lock so interruption never strands a lockfile.
  // The lock belongs to the price folder, never the user's offer ledger.
  const { DatabaseSync } = await import('node:sqlite');
  let changed = false, delta;
  const lock = new DatabaseSync(join(folder, '.market-writer.sqlite'));
  try {
    lock.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    signal?.throwIfAborted();
    const packaged = join(bundle, file);
    const bundled = existsSync(packaged) ? packagedWeek(file) : undefined;
    checkRecency(result, bundled);
    // A manual refresh can target a release outside the in-memory window.
    // Always read its actual file again *after* obtaining the write lock.
    let previous;
    try { previous = readUpdate(folder, file); }
    catch (error) {
      // Invalid downloads can be repaired, but an I/O fault must not allow
      // replacement of a potentially newer and still valid release.
      if (error.code && error.code !== 'ENOENT') throw error;
    }
    checkRecency(result, previous);
    const baseline = previous ?? (existsSync(target) ? undefined : bundled);
    changed = !baseline || !isDeepStrictEqual(baseline, { ...result, revision: baseline.revision });
    if (expected !== undefined) {
      const info = lstatSync(target, { throwIfNoEntry: false });
      if (info && (!info.isFile() || info.size > 5_000_000 || !previous))
        throw Error('Cannot replace an unverified release');
      const bytes = info && readFileSync(target);
      const actual = bytes ? digest(bytes) : bundled ? digest(JSON.stringify(bundled)) : null;
      if (changed && actual !== expected) throw Error('Backfill base changed');
      if (changed && bytes) preserve(folder, result.week, bytes);
      delta = compareDays(baseline, result);
    }
    if (changed) {
      writeFileSync(stage, data, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(stage, target);
    }
  } finally {
    lock.close();
    if (existsSync(stage)) unlinkSync(stage);
  }
  return { ...(delta && { delta }), week: result.week, revision: ref, changed, products: result.rows.length, through: result.to,
    observations: result.rows.reduce((n, row) => n + row[9].filter(d => d[0] !== null).length, 0) };
}

function readUpdate(folder, file) {
  const path = join(folder, file);
  if (statSync(path).size > 5_000_000) throw new Error('Oversized file');
  const { documents, revision } = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(documents) || documents.length > sites(file).length) throw new Error('Invalid release');
  const week = checked(documents, revision);
  if (file !== week.week + '.json') throw new Error('Mismatched week');
  return week;
}

// Each completed write is an atomic rename, which updates directory metadata.
// Do not read and compile the archive on every search or product expansion.
export function archiveVersion(folder = directory()) {
  if (!folder) return '';
  const stamp = statSync(folder, { bigint: true, throwIfNoEntry: false });
  return stamp ? [folder, stamp.ino, stamp.mtimeNs, stamp.ctimeNs].join(':') : '';
}

export function loadWeeks(folder = directory()) {
  const releases = new Map();
  for (const file of readdirSync(bundle).filter(f => isWeek.test(f.slice(0,-5)) && f.endsWith('.json'))) {
    const week = packagedWeek(file);
    releases.set(week.week, week);
  }
  let ignored = 0, loaded = 0, omitted = 0;
  if (folder && existsSync(folder)) {
    const files = readdirSync(folder).filter(f => f.endsWith('.json') && isWeek.test(f.slice(0,-5))).sort().reverse();
    // Bad files should not displace usable weeks. Bound failed reads as well.
    for (const file of files.slice(0, 2 * updateLimit)) {
      if (loaded === updateLimit) break;
      try {
        const week = readUpdate(folder, file);
        checkRecency(week, releases.get(week.week));
        releases.set(week.week, week);
        loaded++;
      } catch { ignored++; }
    }
    omitted = files.length - loaded - ignored;
  }
  return { ignored, retention: { loaded, omitted, limit: updateLimit },
    weeks: [...releases.values()].sort((a,b) => a.week.localeCompare(b.week)) };
}

// Manual only. Unlike the rolling worker, do not infer a moving latest pin,
// authorize corrections by age, or advance the worker's verification clock.
export async function deepCatchUp({ from, through, revision, corrections, folder = directory(),
  request = fetch, signal, now = Date.now, preview = false } = {}) {
  signal?.throwIfAborted();
  const { deepPlan } = await import('./deep-plan.mjs');
  const plan = deepPlan({ from, through, revision, folder, corrections });
  const report = { ...plan, installed: [], unchanged: [], requests: 0, cached: false,
    remaining: plan.due.map(item => item.week), latest: null };
  if (preview || !plan.due.length) return report;
  const timeout = AbortSignal.timeout(120_000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const counted = (...args) => {
    if (report.requests >= 35) throw Error('Weekly request cap reached');
    report.requests++;
    return request(...args);
  };
  return withWeeklyPolicy(folder, counted, now, async read => {
    const repo = await publication(revision, read, deadline);
    try {
      const latest = await repo.manifest();
      report.latest = latest.week;
      const pending = plan.due.filter(({ week }) => week <= latest.week);
      report.unsupported.push(...report.remaining.filter(w => w > latest.week));
      report.remaining = pending.map(item => item.week);
      report.missing = report.missing.filter(w => w <= latest.week);
      report.due = pending;
      for (const { week, expected } of pending.slice(0, 3)) {
        deadline.throwIfAborted();
        const manifest = week === latest.week ? latest : await repo.manifest(week);
        const result = await install(repo, manifest, folder, deadline, expected);
        if (result.changed) report.installed.push(result);
        else report.unchanged.push(week);
        report.remaining.shift();
      }
      return report;
    } catch (cause) {
      // Keep the completed checkpoints and counts even when the last file fails.
      const error = new Error('Backfill interrupted after ' + report.requests + ' requests', { cause });
      error.progress = { ...report, cached: null };
      throw error;
    }
  });
}
