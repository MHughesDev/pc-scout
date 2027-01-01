import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { packWeek } from './release.mjs';

const source = 'pricify-ai/pc-hardware-prices';
const feeds = ['cpu', 'hdd', 'psu', 'rams', 'rtx', 'ssd', 'vga', 'ecc', 'motherboards', 'pccase'];
const bundle = fileURLToPath(new URL('./data/', import.meta.url));
const directory = () => process.env.PC_SCOUT_MARKET_DIR || join(homedir(), '.pc-scout', 'market');
const isWeek = /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/;
const sites = week => week < '2026-W46' ? feeds.slice(0,7) : feeds;

async function json(url, request, signal, max = 1_000_000) {
  const response = await request(url, {
    signal, redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'PC-Scout-open-history' },
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('Price publication unavailable (' + response.status + ')');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > max) throw new Error('Publication exceeds budget');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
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
}

/** Explicit CLI only. No user queries, credentials, redirects or arbitrary hosts. */
export async function refreshWeek({ week, revision, folder = directory(), request = fetch } = {}) {
  if (week !== undefined && (!isWeek.test(week) || week < '2026-W41')) throw new Error('Expected YYYY-Www');
  const signal = AbortSignal.timeout(60_000);
  const ref = revision ?? (await json('https://api.github.com/repos/' + source + '/git/ref/heads/main',
    request, signal, 100_000)).object?.sha;
  if (typeof ref !== 'string' || !/^[a-f0-9]{40}$/.test(ref)) throw new Error('Invalid price source revision');
  const prefix = week ? 'data/' + week.replace('-', '/') : 'latest';
  const documents = [];
  for (const name of sites(week ?? '9999-W52')) {
    const doc = await json('https://raw.githubusercontent.com/' + source + '/' + ref + '/' +
      prefix + '/json/' + name + '.live.json', request, signal);
    if (doc.site !== name + '.live' || (week && doc.week !== week)) throw new Error('Price source mismatch');
    documents.push(doc);
  }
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
  return { week: result.week, revision: ref, products: result.rows.length, through: result.to };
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
    for (const file of files.slice(-26)) {
      try {
        const path = join(folder, file);
        if (statSync(path).size > 5_000_000) throw new Error('Oversized file');
        const { documents, revision } = JSON.parse(readFileSync(path, 'utf8'));
        if (!Array.isArray(documents) || documents.length > feeds.length) throw new Error('Invalid release');
        const week = checked(documents, revision);
        if (file !== week.week + '.json') throw new Error('Mismatched week');
        checkRecency(week, releases.get(week.week));
        releases.set(week.week, week);
      } catch { ignored++; }
    }
  }
  return { ignored, weeks: [...releases.values()].sort((a,b) => a.week.localeCompare(b.week)) };
}
