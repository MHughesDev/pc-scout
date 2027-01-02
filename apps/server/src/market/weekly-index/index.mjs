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
