import { exact, literal, partKey, type Part } from '../claims/scope.js';
import { readTable, type Adapter } from './table.js';

// mpn is the FRU. Section is the exact machine type from the reviewed
// service table. The revision belongs to that machine, never a serial.
export interface ServicePart extends Part {
  kind: 'battery' | 'panel' | 'rack';
  supported: boolean;
  replacedBy?: string;
  voltageV?: number; connector?: string; pinout?: string;
  depthMm?: number; rail?: string; backplane?: string;
}
const keys = ['mpn','revision','section','kind','supported','replacedBy'];
export const serviceParts: Adapter<ServicePart> = {
  parser: 'pc-128.v1', categories: ['laptop_parts','server_parts'], key: partKey,
  parse(row, scope) {
    const allowed = row.kind === 'battery' ? ['voltageV','connector'] :
      row.kind === 'panel' ? ['connector','pinout'] : ['depthMm','rail','backplane'];
    for (const key of allowed) {
      if (!(key in row)) continue;
      const v = row[key];
      if (key === 'depthMm' || key === 'voltageV') {
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 10000) return null;
      } else if (!literal(v)) return null;
    }
    if (Object.keys(row).some(k => !keys.includes(k) && !allowed.includes(k)) || !exact(row.section) ||
      typeof row.supported !== 'boolean' || ('replacedBy' in row && !exact(row.replacedBy))) return null;
    if (scope.category === 'server_parts' ? row.kind !== 'rack' :
      row.kind !== 'battery' && row.kind !== 'panel') return null;
    return row as unknown as ServicePart;
  },
};

export function lookupService(dir: string, machineType: string, revision: string, fru: string, now: number) {
  const release = readTable(serviceParts, dir, now);
  const chain: ServicePart[] = [];
  if (!release) return { state: 'no-table' as const, chain };
  const { scope, rows } = release.table;
  const { source, edition, license, verifiedMs, category } = scope;
  const origin = { source, edition, license, verifiedMs, category, chain };
  const index = new Map(rows.map(row => [partKey(row),row]));
  const visited = new Set<string>();
  let mpn = fru;
  for (;;) {
    if (visited.has(mpn)) return { ...origin, state: 'cycle' as const };
    visited.add(mpn);
    const row = index.get(partKey({ mpn, revision, section: machineType }));
    if (!row || (chain.length && row.kind !== chain[0]!.kind)) {
      return { ...origin, state: chain.length ? 'unresolved-replacement' as const : 'unlisted' as const };
    }
    chain.push(row);
    if (!row.replacedBy) return { ...origin, state: 'resolved' as const, row };
    mpn = row.replacedBy;
  }
}

type Host = Pick<ServicePart, 'kind'|'voltageV'|'connector'|'pinout'|'rail'|'backplane'> & { availableMm?: number };
export function assessService(dir: string, machineType: string, revision: string, fru: string, host: Host, now: number) {
  const result = lookupService(dir, machineType, revision, fru, now);
  if (result.state !== 'resolved') return { result, status: 'unknown' };
  const { row } = result;
  const same = (a: unknown, b: unknown) => a == null || b == null ? undefined : a === b;
  const checks: Record<string, boolean | undefined> = { supported: row.supported, type: host.kind === row.kind };
  if (row.kind === 'rack') {
    checks.rail = same(host.rail, row.rail);
    checks.backplane = same(host.backplane, row.backplane);
    checks.depth = row.depthMm && typeof host.availableMm === 'number' && Number.isFinite(host.availableMm) &&
      host.availableMm >= 0 ? row.depthMm <= host.availableMm : undefined;
  } else {
    checks.connector = same(host.connector, row.connector);
    if (row.kind === 'panel') checks.pinout = same(host.pinout, row.pinout);
    else checks.voltage = same(host.voltageV, row.voltageV);
  }
  const values = Object.values(checks);
  return { result, checks, status: values.includes(false) ? 'incompatible' : values.includes(undefined) ? 'unknown' : 'compatible' };
}
