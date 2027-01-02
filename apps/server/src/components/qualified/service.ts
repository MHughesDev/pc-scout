import { exact, partKey, type Part } from '../claims/scope.js';
import { readTable, type Adapter } from './table.js';

// mpn is the FRU. Section is the exact machine type from the reviewed
// service table. The revision belongs to that machine, never a serial.
export interface ServicePart extends Part {
  kind: 'battery' | 'panel' | 'rack';
  supported: boolean;
  replacedBy?: string;
}
const keys = ['mpn','revision','section','kind','supported','replacedBy'];
export const serviceParts: Adapter<ServicePart> = {
  parser: 'pc-128.v1', categories: ['laptop_parts','server_parts'], key: partKey,
  parse(row, scope) {
    if (Object.keys(row).some(k => !keys.includes(k)) || !exact(row.section) ||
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
