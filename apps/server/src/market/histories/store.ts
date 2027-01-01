import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { catalogFolder, exclusive } from '../catalog/store.js';
import { categories, check, digest, isDay, maxRows, safeText, validId, type Category, type Series } from './release.js';

export const historiesFolder = (root?: string) => join(catalogFolder(root), 'histories');
const file = 'observations.json';
const maxBytes = 24 * 1024 * 1024;
const hashes: Record<Category, string> = {
  gpu: '4ef264555b026a5851be3f3117ebd266dccf0255fcb84e9f1525fc2bf43cde89',
  cpu: 'b7b0398ada5fa4dbc2762d7476fb53517d14a3194761dcdc0d0000dd45dccdaa',
  ram: '80f471e9cea303c4a6a1b4791af8f752f9dea34f67bde73fcb98d1d2c8a61862',
  ssd: '7583fb7ffdf071d7ec57d176be446b477d1a2587b3d5025b2f9a7917bff7b2b3',
  hdd: '298b40f2b7bb78fdc6a8960c8649b4bb627929be48c750b75820f8e5483065c3',
  minipc: 'acfd730af7635fd683d3773107a20d6940d65991c165d51e806a29d8ae7e914d',
  oled: 'b300f98df8298c8aa06fb159920695d75b2bb55aa57e96990660e5ae4ee76da5',
};

function bundle(): Series[] {
  return categories.map(category => {
    const data = JSON.parse(readFileSync(new URL('./data/' + category + '.json', import.meta.url), 'utf8'));
    check(digest(JSON.stringify(data)) === hashes[category], 'bundle digest');
    return data;
  });
}

function summarize(series: Series[], collected: number | null) {
  const count = (get: (s: Series) => number) => series.reduce((a, b) => a + get(b), 0);
  return {
    date: series[0]!.through, observations: count(s => s.rows.length), groups: count(s => Object.keys(s.groups).length),
    discovery: count(s => s.discovery), conflicts: count(s => s.conflicts), missingMethod: count(s => s.missingMethod),
    duplicates: count(s => s.duplicates), raw: count(s => s.count), collected, series,
  };
}

function keys(s: Series) {
  return new Map(s.rows.map(([day, id, method, t, cents]) =>
    [day + '/' + id, JSON.stringify([method, s.groups[id], s.titles[t], cents])]));
}

// Compare the actual evidence rather than title indexes or row positions.
// Never accept a shorter rolling file, a changed ID, or a new price for a
// previously sealed day. Corrections require a separately reviewed release.
function validate(next: Series[], prior: Series[], now: number) {
  check(Array.isArray(next) && next.length === categories.length, 'incomplete set');
  for (const [i, series] of next.entries()) {
    const old = prior[i]!;
    check(series.category === categories[i] && isDay(series.through, now) && series.through === next[0]!.through &&
      series.through >= old.through && /^[a-f0-9]{64}$/.test(series.sha256) && /^\d+\.\d+\.\d+$/.test(series.version),
    'release identity or date');
    check(Array.isArray(series.rows) && series.count <= maxRows && Array.isArray(series.titles) &&
      series.titles.every(t => safeText(t, 300)) && Object.entries(series.groups).every(([id, fields]) =>
        validId(id) && Array.isArray(fields) && fields.length && fields.every(s => safeText(s, 160))), 'group or title');
    const omitted = [series.discovery, series.conflicts, series.missingMethod, series.duplicates];
    check(omitted.every(n => Number.isInteger(n) && n >= 0) &&
      series.rows.length + omitted.reduce((a,b) => a + b) === series.count, 'accounting');
    const groups = new Set<string>();
    for (const row of series.rows) {
      const [day, id, version, title, cents] = row;
      check(Array.isArray(row) && row.length === 5 && isDay(day, now) && day <= series.through &&
        validId(id) && Object.hasOwn(series.groups, id) && Number.isInteger(title) && series.titles[title] &&
        Number.isInteger(version) && version >= 1 && version <= 99 && Number.isInteger(cents) &&
        cents >= 1 && cents < 100_000_000, 'retained observation');
      groups.add(id);
    }
    check(groups.size === Object.keys(series.groups).length && series.rows.some(r => r[0] === series.through), 'group count');
    const before = keys(old), after = keys(series);
    check(after.size === series.rows.length, 'duplicate date');
    for (const [key, contents] of before) check(after.get(key) === contents, 'conflicting or missing history');
    for (const key of after.keys()) {
      check(key.slice(0, 10) > old.through || before.has(key), 'unexpected previous day');
    }
    if (series.through === old.through) check(series.sha256 === old.sha256, 'revision needs review');
    else check(series.sha256 !== old.sha256, 'stale CSV');
  }
}

export function loadHistories(root?: string | null, now = Date.now()) {
  const original = bundle();
  if (root !== null) {
    const path = join(historiesFolder(root), file);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats) {
      check(stats.isFile() && stats.size <= maxBytes, 'file');
      const { series, collected, checksum } = JSON.parse(readFileSync(path, 'utf8'));
      check(Number.isSafeInteger(collected) && collected <= now && Date.parse(series[0]?.through) <= collected &&
        digest(JSON.stringify({ series, collected })) === checksum, 'archive checksum or time');
      validate(series, original, now);
      return summarize(series, collected);
    }
  }
  return summarize(original, null);
}

export function installHistories(series: Series[], root: string | undefined, now: () => number,
  guard: (db: DatabaseSync) => void) {
  const folder = historiesFolder(root);
  return exclusive(folder, db => {
    guard(db);
    const collected = now();
    const previous = loadHistories(root, collected);
    validate(series, previous.series, collected);
    const { date, observations } = summarize(series, collected);
    const added = observations - previous.observations;
    if (added > 0) {
      const checksum = digest(JSON.stringify({ series, collected }));
      const data = JSON.stringify({ series, collected, checksum });
      check(Buffer.byteLength(data) <= maxBytes, 'stored size');
      const staging = join(folder, '.pending-' + randomUUID());
      try {
        writeFileSync(staging, data, { flag: 'wx', mode: 0o600, flush: true });
        guard(db);
        renameSync(staging, join(folder, file));
      } finally { rmSync(staging, { force: true }); }
    }
    return { date, observations, added };
  });
}
