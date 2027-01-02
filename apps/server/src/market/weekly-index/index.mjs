// A local, read-only companion to the rolling Market view. File names and
// compact provenance can span years. At most one downloaded release is decoded at a time.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { directory, loadWeeks } from '../refresh.mjs';
import { packWeek, weekOf } from '../release.mjs';
import { sites } from '../publication.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytesLimit = 5_000_000;
const interval = 7 * 86_400_000;
const first = '2026-W41';

function entries(folder) {
  if (!folder) return [];
  let names;
  try { names = readdirSync(folder); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return names.filter(name => /^\d{4}-W\d{2}\.json$/.test(name)).sort().map(name => {
    const file = join(folder, name);
    const st = lstatSync(file, { bigint: true });
    return { week: name.slice(0, -5), file, regular: st.isFile(),
      stamp: [st.dev, st.ino, st.size, st.ctimeNs, st.mtimeNs].join(':') };
  });
}

function readLocal(entry, asOf) {
  if (!entry.regular) return { reason: 'not-regular' };
  const fd = openSync(entry.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let raw;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { reason: 'not-regular' };
    if (stat.size > bytesLimit) return { reason: 'oversized' };
    raw = Buffer.alloc(stat.size);
    let pos = 0;
    while (pos < raw.length) {
      const n = readSync(fd, raw, pos, raw.length - pos);
      if (!n) throw new Error('Weekly release changed during read');
      pos += n;
    }
  } finally { closeSync(fd); }
  const digest = sha(raw);
  try {
    const { documents, revision } = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(raw));
    const expected = sites(entry.week);
    if (!Array.isArray(documents) || documents.length !== expected.length ||
        typeof revision !== 'string' || entry.week < first) return { reason: 'unsupported-release', digest };
    const data = packWeek(documents, revision, asOf);
    if (data.week !== entry.week || !expected.every(s => data.feeds.some(f => f.site === s + '.live')))
      return { reason: 'wrong-week-or-feeds', digest };
    return { data, digest };
  } catch {
    return { reason: 'invalid-release', digest };
  }
}

function compare(local, bundled) {
  if (!bundled) return 'download';
  const differences = local.feeds.map(f =>
    Date.parse(f.generated) - Date.parse(bundled.feeds.find(b => b.site === f.site).generated));
  if (differences.some(n => n < 0)) return 'older';
  if (differences.some(n => n > 0)) return 'revised';
  return isDeepStrictEqual({ ...local, revision: bundled.revision }, bundled) ? 'duplicate' : 'conflict';
}

function inspect(key, local, bundled, asOf) {
  const input = local && readLocal(local, asOf);
  const status = !input ? 'bundled' : input.reason ? 'invalid' : compare(input.data, bundled);
  const downloaded = status === 'download' || status === 'revised' || status === 'duplicate';
  const data = downloaded ? input.data : bundled;
  const observations = data?.rows.reduce((sum, r) => sum + r[9].filter(d => d[0] !== null).length, 0) ?? 0;
  const digest = downloaded ? input.digest : data ? sha(JSON.stringify(data)) : null;
  const info = {
    week: key, status, reason: input?.reason ?? (['conflict', 'older'].includes(status) ? status : null),
    revision: data?.revision ?? null, digest,
    downloadedDigest: input?.digest ?? null, downloadedRevision: input?.data?.revision ?? null,
    bundledRevision: bundled?.revision ?? null, selected: downloaded ? 'download' : data ? 'bundle' : null,
    from: data?.from ?? null, to: data?.to ?? null, products: data?.rows.length ?? 0,
    observations, missingDays: (data?.rows.length ?? 0) * 7 - observations,
  };
  return { info, data };
}

// Used by an explicit historical lookup. Re-read and revalidate the selected
// edition instead of retaining all product rows or trusting a prior index.
export function readIndexedWeek(week, { folder = directory(), digest, asOf = Date.now() } = {}) {
  if (typeof week !== 'string' || !/^\d{4}-W\d{2}$/.test(week)) throw new Error('Invalid week');
  const local = entries(folder).find(e => e.week === week);
  const bundled = loadWeeks(null).weeks.find(w => w.week === week);
  if (!local && !bundled) return null;
  const result = inspect(week, local, bundled, asOf);
  if (digest !== undefined && digest !== result.info.digest) throw new Error('Weekly edition changed');
  return result.data ?? null;
}

function snapshot(files, bundleHash) {
  return sha(JSON.stringify([files, bundleHash]));
}

// The cursor is a local checkpoint, never permission to make a request. Bind it
// to the exact candidate list so an intervening install cannot shift offsets.
function encode(state) {
  const text = JSON.stringify(state);
  return Buffer.from(text).toString('base64url') + '.' + sha(text);
}

function decode(cursor, fingerprint) {
  if (typeof cursor !== 'string' || cursor.length > 512) throw new Error('Invalid weekly cursor');
  let state;
  try { state = JSON.parse(Buffer.from(cursor.split('.')[0], 'base64url').toString()); }
  catch { throw new Error('Invalid weekly cursor'); }
  if (!state || encode(state) !== cursor || !Number.isSafeInteger(state.offset) || state.offset < 1 ||
      !Number.isSafeInteger(state.accepted) || state.accepted < 0 || state.accepted > state.offset ||
      !Number.isSafeInteger(state.now) || state.now > Date.now() ||
      !(state.previous === null || (Number.isSafeInteger(state.previous) &&
        state.previous <= state.now && state.previous >= Date.parse('2026-10-05'))))
    throw new Error('Invalid weekly cursor');
  if (state.fingerprint !== fingerprint) throw new Error('Weekly archive changed. Restart from the first page.');
  return state;
}

function capture(folder) {
  const bundles = new Map(loadWeeks(null).weeks.map(w => [w.week, w]));
  const files = entries(folder);
  const byKey = new Map(files.map(f => [f.week, f]));
  const keys = [...new Set([...bundles.keys(), ...byKey.keys()])].sort().reverse();
  const bundleHash = sha(JSON.stringify([...bundles.values()]));
  const fingerprint = snapshot(files, bundleHash);
  let rank = 0;
  for (const key of keys) {
    if (byKey.has(key) && /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(key)) byKey.get(key).rank = rank++;
  }
  return { bundles, byKey, keys, bundleHash, fingerprint };
}

function page(context, opts) {
  const { bundles, byKey, keys, fingerprint } = context;
  const { cursor, limit = 12 } = opts;
  if (!Number.isInteger(limit) || limit < 1 || limit > 52) throw new Error('Expected a page size of 1 to 52');
  const state = cursor === undefined ? { offset: 0, accepted: 0, previous: null, now: Date.now(), fingerprint }
    : decode(cursor, fingerprint);
  if (state.offset >= keys.length) throw new Error('Invalid weekly cursor');
  const rows = [], backfill = [];
  const counts = { loaded: 0, invalid: 0, older: 0, conflict: 0, duplicate: 0, revised: 0,
    omitted: 0, outsideView: 0, observations: 0, missingDays: 0 };
  for (const key of keys.slice(state.offset, state.offset + limit)) {
    const local = byKey.get(key);
    // Mirror the filename and attempt bounds of the rolling view independently
    // of the full index. Its cap counts valid updates, including bundle overlaps.
    const inView = local && local.rank < 52 && state.accepted < 26;
    const { info } = inspect(key, local, bundles.get(key), state.now);
    if (local && !inView) counts.omitted++;
    if (info.selected === 'download') {
      if (inView) state.accepted++;
      else counts.outsideView++;
    }
    if (Object.hasOwn(counts, info.status)) counts[info.status]++;
    rows.push({ ...info, outsideView: info.selected === 'download' && !inView });
    if (info.selected) {
      const monday = Date.parse(info.from);
      if (state.previous !== null) {
        for (let date = state.previous - interval; date > monday; date -= interval)
          backfill.push(weekOf(date));
      }
      state.previous = monday;
      counts.loaded++;
      counts.observations += info.observations;
      counts.missingDays += info.missingDays;
    }
    state.offset++;
  }
  return { rows, counts, backfill, totalCandidates: keys.length,
    next: state.offset === keys.length ? null : encode(state) };
}

export function* weeklyPages({ folder = directory(), cursor, limit } = {}) {
  const context = capture(folder);
  do {
    const result = page(context, { cursor, limit });
    if (snapshot(entries(folder), context.bundleHash) !== context.fingerprint)
      throw new Error('Weekly archive changed. Restart from the first page.');
    yield result;
    cursor = result.next;
  } while (cursor);
}

export function weeklyPage(options) {
  return weeklyPages(options).next().value;
}
