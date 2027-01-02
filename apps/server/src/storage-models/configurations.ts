import { storageIndex } from './routes.js';

const units = { GB: 1000n**3n, TB: 1000n**4n, GiB: 1024n**3n, TiB: 1024n**4n };
export function capacityBytes(size: string) {
  const m = /^([1-9]\d{0,8}|0)(?:\.(\d{1,9}))? (GB|TB|GiB|TiB)$/.exec(size);
  if (!m) return null;
  const numerator = BigInt(m[1]! + (m[2] ?? '')) * units[m[3] as keyof typeof units];
  const denominator = 10n**BigInt(m[2]?.length ?? 0);
  return numerator && numerator % denominator === 0n ? String(numerator/denominator) : null;
}

type Group = ReturnType<ReturnType<typeof storageIndex>>['items'][number];
type Query = Pick<Group,'maker'|'model'|'kind'> & { size?:string };
const label = (r:Query) => JSON.stringify([r.kind,r.maker,r.model]);
export function driveBook() {
  const page = storageIndex();
  const { total, coverage } = page({});
  const labels = new Map<string, Group[]>();
  let retained = 0;
  for (let offset=0;offset<total;offset+=25) for (const row of page({offset}).items) {
    const key = label(row);
    if (!labels.has(key)) labels.set(key,[]);
    labels.get(key)!.push(row);
    retained += row.reports;
  }
  if (retained !== coverage.evidence) throw Error('incomplete-drive-index');
  const summary = {
    release:coverage.revision,groups:total,reports:retained,labels:labels.size,
    multiSize:[...labels.values()].filter(g=>g.length>1).length,
    capacities:coverage.sizes.map(size => ({size, nominalBytes:capacityBytes(size)})),
  };
  return { summary, find(q:Query) {
    const variants = labels.get(label(q)) ?? [];
    const matches = q.size && capacityBytes(q.size) ? variants.filter(g => capacityBytes(g.size) === capacityBytes(q.size!)) : [];
    const reason = !variants.length ? 'unknown-model' : !q.size ? 'capacity-required' :
      matches.length === 1 ? 'reported-group' : matches.length > 1 ? 'ambiguous-size' : 'unreported-size';
    return { reason, sizes:variants.map(v=>v.size), group:matches.length === 1 ? matches[0] : null };
  } };
}
