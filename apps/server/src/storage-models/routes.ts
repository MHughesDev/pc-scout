import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';

const release = '9766aaf125511447fa49c8ed29a798b64e9f142401bff3d2c2cd970cc491c93a';
const kinds = ['HDD', 'NVMe', 'SSD'] as const;
type Kind = typeof kinds[number];
type Query = { q?: string; kind?: Kind; maker?: string; size?: string; offset?: number };
type Totals = { raw: number; conflictRows: number; duplicates: number; excluded: number; evidence: number; groups: number };
interface Manifest {
  publisher: string; source: string; revision: string; license: string; terms: string; conflictKeys: number;
  classes: (Totals & { kind: Kind; reasons: Record<string, number>; sha256: string; inputSha256: string })[];
}
const nominal = /^[1-9]\d*(?:\.\d+)? [GT]B$/;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const sizeOrder = (label: string) => Number.parseFloat(label) * (label.endsWith('TB') ? 1000 : 1);

function check(ok: unknown, issue: string): asserts ok {
  if (!ok) throw new Error('Invalid storage release: ' + issue);
}
function read(name: string, sha: string) {
  const bytes = readFileSync(new URL('./data/' + name, import.meta.url));
  check(bytes.length < 300_000 && createHash('sha256').update(bytes).digest('hex') === sha, 'checksum');
  return bytes.toString('utf8');
}

// No per-system data is needed for lookup. Reject extra columns and invalid support.
export function decodeGroups(kind: Kind, data: string) {
  const seen = new Set<string>();
  return data.trimEnd().split('\n').map(line => {
    const tuple = JSON.parse(line);
    check(Array.isArray(tuple) && tuple.length === 4, 'row');
    const [maker, model, size, reports] = tuple as [string, string, string, number];
    check(typeof maker === 'string' && /^[A-Za-z0-9 .+-]{1,9}$/.test(maker) && maker.trim() === maker &&
      typeof model === 'string' && /^[A-Za-z0-9 _."()+-]{1,18}$/.test(model) && model.trim() === model &&
      /[a-z]/i.test(model) && /[0-9]/.test(model) && !/\.\.\./.test(maker + model) && !/\b[a-f0-9]{12}\b/i.test(model) &&
      typeof size === 'string' && nominal.test(size) && count(reports) && reports >= 2, 'labels or report count');
    const key = [maker, model, size].join('|');
    check(!seen.has(key), 'duplicate group');
    seen.add(key);
    return { kind, maker, model, size, reports };
  });
}

export function storageIndex(manifest: Manifest = JSON.parse(read('manifest.json', release))) {
  check(manifest.source === 'https://github.com/linuxhw/SMART' && manifest.publisher === 'Linux Hardware' &&
    manifest.license === 'CC BY 4.0' && manifest.terms === 'https://creativecommons.org/licenses/by/4.0/' &&
    /^[a-f0-9]{40}$/.test(manifest.revision) && count(manifest.conflictKeys) && manifest.classes.length === kinds.length,
  'publication');
  const totals: Totals = { raw: 0, conflictRows: 0, duplicates: 0, excluded: 0, evidence: 0, groups: 0 };
  const rows = manifest.classes.flatMap((c, i) => {
    check(c.kind === kinds[i] && /^[a-f0-9]{64}$/.test(c.inputSha256), 'class');
    const list = decodeGroups(c.kind, read(c.kind + '.jsonl', c.sha256));
    const reasons = Object.values(c.reasons);
    check(list.length === c.groups && list.reduce((n, r) => n + r.reports, 0) === c.evidence &&
      reasons.every(count) && reasons.reduce((n, v) => n + v, 0) === c.excluded &&
      c.raw === c.conflictRows + c.duplicates + c.excluded + c.evidence, 'reconciliation');
    for (const key of Object.keys(totals) as (keyof Totals)[]) {
      check(count(c[key]), 'count');
      totals[key] += c[key];
    }
    return list;
  });
  check(manifest.conflictKeys * 2 <= totals.conflictRows, 'conflicts');
  const label = (r: typeof rows[number]) => [r.kind, r.maker, r.model].join('|');
  const sizesByLabel = new Map<string, number>();
  for (const r of rows) sizesByLabel.set(label(r), (sizesByLabel.get(label(r)) ?? 0) + 1);
  const index = rows.map(r => ({ search: [r.maker, r.model, r.size].join(' ').toLowerCase(),
    row: { ...r, sizeCount: sizesByLabel.get(label(r))! } }));
  const makers = [...new Set(rows.map(r => r.maker))].sort();
  const sizes = [...new Set(rows.map(r => r.size))].sort((a, b) => sizeOrder(a) - sizeOrder(b));
  const coverage = { ...manifest, ...totals, makers, sizes,
    multiSizeLabels: [...sizesByLabel.values()].filter(n => n > 1).length,
    scope: 'Source reports grouped by published class, maker, model and capacity. Reports may overlap. No SKU, availability or reliability inference.' };
  return ({ q, kind, maker, size, offset = 0 }: Query) => {
    const words = q?.trim().toLowerCase().split(/\s+/) ?? [];
    const filtered = index.filter(({ row, search }) => (!kind || kind === row.kind) && (!maker || maker === row.maker) &&
      (!size || size === row.size) && words.every(w => search.includes(w)));
    return { coverage, total: filtered.length, offset, items: filtered.slice(offset, offset + 25).map(r => r.row) };
  };
}

export function registerStorageModels(app: FastifyInstance) {
  let index: ReturnType<typeof storageIndex> | undefined;
  app.get<{ Querystring: Query }>('/api/storage-models', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 100 }, kind: { type: 'string', enum: kinds },
      maker: { type: 'string', minLength: 1, maxLength: 9 },
      size: { type: 'string', maxLength: 12, pattern: nominal.source },
      offset: { type: 'integer', minimum: 0, maximum: 100_000 },
    } } },
  }, async (request, reply) => {
    try { index ??= storageIndex(); }
    catch { return reply.code(503).send({ error: 'Storage reference unavailable' }); }
    return index(request.query);
  });
}
