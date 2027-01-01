import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { packWeek, weekOf } from './release.mjs';
import { publication, sites } from './publication.mjs';

const updateLimit = 26;
const bundle = fileURLToPath(new URL('./data/', import.meta.url));
const directory = () => process.env.PC_SCOUT_MARKET_DIR || join(homedir(), '.pc-scout', 'market');
const isWeek = /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/;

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
}

/** Explicit CLI only. No user queries, credentials, redirects or arbitrary hosts. */
export async function refreshWeek({ week, revision, folder = directory(), request = fetch } = {}) {
  if (week !== undefined && (typeof week !== 'string' || !isWeek.test(week) || week < '2026-W41')) throw new Error('Expected YYYY-Www');
  const repo = await publication(revision, request, AbortSignal.timeout(60_000));
  return install(repo, await repo.manifest(week), folder);
}

// Reconstruct the work list from the validated local files. Each completed week
// is its own checkpoint if a later download fails or the process is stopped.
export async function catchUp({ revision, folder = directory(), request = fetch } = {}) {
  const repo = await publication(revision, request, AbortSignal.timeout(120_000));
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
      installed.push(await install(repo, manifest, folder));
    } catch (cause) {
      throw new Error('Could not install ' + week + '. Completed weeks kept: ' +
        (installed.map(w => w.week).join(', ') || 'none'), { cause });
    }
  }
  return { revision: repo.revision, latest: latest.week, installed, remaining: due.slice(installed.length) };
}

async function install(repo, manifest, folder) {
  const ref = repo.revision;
  const documents = await repo.download(manifest);
  const result = checked(documents, ref);
  // Keep full upstream releases so customized or damaged inputs are revalidated
  // on reload exactly as they are on first installation.
  const data = JSON.stringify({ revision: ref, documents });
  if (Buffer.byteLength(data) > 5_000_000) throw new Error('Week exceeds local storage budget');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  checkRecency(result, loadWeeks(folder).weeks.find(w => w.week === result.week));
  const target = join(folder, result.week + '.json');
  const stage = join(folder, '.pending-' + randomUUID());
  try {
    writeFileSync(stage, data, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(stage, target);
  } finally {
    if (existsSync(stage)) unlinkSync(stage);
  }
  return { week: result.week, revision: ref, products: result.rows.length, through: result.to,
    observations: result.rows.reduce((n, row) => n + row[9].filter(d => d[0] !== null).length, 0) };
}

export function loadWeeks(folder = directory()) {
  const releases = new Map();
  for (const file of readdirSync(bundle).filter(f => isWeek.test(f.slice(0,-5)) && f.endsWith('.json'))) {
    const week = JSON.parse(readFileSync(join(bundle, file), 'utf8'));
    releases.set(week.week, week);
  }
  let ignored = 0;
  if (folder && existsSync(folder)) {
    const files = readdirSync(folder).filter(f => f.endsWith('.json') && isWeek.test(f.slice(0,-5))).sort();
    for (const file of files.slice(-updateLimit)) {
      try {
        const path = join(folder, file);
        if (statSync(path).size > 5_000_000) throw new Error('Oversized file');
        const { documents, revision } = JSON.parse(readFileSync(path, 'utf8'));
        if (!Array.isArray(documents) || documents.length > sites(file).length) throw new Error('Invalid release');
        const week = checked(documents, revision);
        if (file !== week.week + '.json') throw new Error('Mismatched week');
        checkRecency(week, releases.get(week.week));
        releases.set(week.week, week);
      } catch { ignored++; }
    }
  }
  return { ignored, weeks: [...releases.values()].sort((a,b) => a.week.localeCompare(b.week)) };
}
