import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { packWeek, weekOf } from './release.mjs';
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
export async function refreshWeek({ week, revision, folder = directory(), request = fetch } = {}) {
  if (week !== undefined && (typeof week !== 'string' || !isWeek.test(week) || week < '2026-W41')) throw new Error('Expected YYYY-Www');
  const repo = await publication(revision, request, AbortSignal.timeout(60_000));
  return install(repo, await repo.manifest(week), folder);
}

// Reconstruct the work list from the validated local files. Each completed week
// is its own checkpoint if a later download fails or the process is stopped.
export async function catchUp({ revision, folder = directory(), request = fetch, signal, onInstalled } = {}) {
  const timeout = AbortSignal.timeout(120_000);
  const deadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
  deadline.throwIfAborted();
  const repo = await publication(revision, request, deadline);
  const latest = await repo.manifest();
  const existing = new Map(loadWeeks(folder).weeks.map(w => [w.week, w]));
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
  for (const week of due.slice(0, 3)) {
    try {
      const manifest = week === latest.week ? latest : await repo.manifest(week);
      installed.push(await install(repo, manifest, folder, deadline));
      onInstalled?.(installed.length, due.length - installed.length);
    } catch (cause) {
      throw new Error('Could not install ' + week + '. Completed weeks kept: ' +
        (installed.map(w => w.week).join(', ') || 'none'), { cause });
    }
  }
  return { revision: repo.revision, latest: latest.week, installed, remaining: due.slice(installed.length) };
}

async function install(repo, manifest, folder, signal) {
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
  const lock = new DatabaseSync(join(folder, '.market-writer.sqlite'));
  try {
    lock.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    const packaged = join(bundle, file);
    if (existsSync(packaged)) checkRecency(result, packagedWeek(file));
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
    if (!isDeepStrictEqual(previous, result)) {
      writeFileSync(stage, data, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(stage, target);
    }
  } finally {
    lock.close();
    if (existsSync(stage)) unlinkSync(stage);
  }
  return { week: result.week, revision: ref, products: result.rows.length, through: result.to,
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
