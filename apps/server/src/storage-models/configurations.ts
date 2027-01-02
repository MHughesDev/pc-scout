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

export interface Drive {
  id:string;
  kind:'storage'|'external_storage'|'optical_drive';
  size?:string;
  bay?:string;
  protocol?:string;
  bridge?:string;
  logicalBytes?:number;
  physicalBytes?:number;
  watts?:number;
  read?:string[];
  write?:string[];
  disputed?:string[];
}
export interface Mount {
  id:string;
  bay?:string;
  protocols?:string[];
  bridges?:string[];
  sectors?:number[];
  watts?:number;
  medium?:{ action:'read'|'write'; name:string };
}

export function driveFit(d: Drive,m: Mount) {
  const missing:string[] = [], failed:string[] = [];
  const requireMatch = (field:string, actual:unknown, options?:unknown[]) => {
    if (d.disputed?.includes(field) || actual === undefined || actual === '' || !Array.isArray(options)) missing.push(field);
    else if (!options.includes(actual)) failed.push(field);
  };
  requireMatch('bay',d.bay,m.bay ? [m.bay] : undefined);
  requireMatch('protocol',d.protocol,m.protocols);
  if (d.kind === 'external_storage' || d.bridge !== undefined) requireMatch('bridge',d.bridge,m.bridges);
  if (d.kind === 'optical_drive') {
    if (m.medium && ['read','write'].includes(m.medium.action)) {
      requireMatch(m.medium.action,m.medium.name,d[m.medium.action]);
    } else missing.push('media-action');
  } else {
    const valid = (n?:number): n is number => Number.isSafeInteger(n) && n! > 0 && n! <= 65536;
    if (!valid(d.logicalBytes) || !valid(d.physicalBytes) || d.physicalBytes % d.logicalBytes ||
        d.disputed?.includes('physicalBytes')) missing.push('sector-format');
    else requireMatch('logicalBytes',d.logicalBytes,m.sectors);
    if (!d.size || !capacityBytes(d.size) || d.disputed?.includes('size')) missing.push('size');
  }
  if (!(typeof d.watts === 'number' && Number.isFinite(d.watts) && d.watts > 0 &&
        typeof m.watts === 'number' && Number.isFinite(m.watts) && m.watts >= 0) ||
      d.disputed?.includes('watts')) missing.push('power');
  else if (d.watts > m.watts) failed.push('power');
  return { drive:d.id, mount:m.id, failed, missing,
    status:failed.length ? 'incompatible' : missing.length ? 'unknown' : 'compatible' };
}
