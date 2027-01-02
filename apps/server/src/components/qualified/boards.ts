import { exact, literal, partKey, type Part } from '../claims/scope.js';
import type { Adapter } from './table.js';

export interface Combination extends Part {
  cpuMpn: string; package: 'boxed' | 'tray'; stepping: string; socket: string; chipset: string;
  bios: string; supported: boolean;
  dimmMpn?: string; population?: number; mode?: string;
  laterBios?: string[];
}
const keys = ['mpn','revision','section','cpuMpn','package','stepping','socket','chipset','bios','supported',
  'dimmMpn','population','mode','laterBios'];
export const boards: Adapter<Combination> = {
  parser: 'pc-122.v1', categories: ['motherboard'],
  parse(r, scope) {
    if (!scope.fields.includes('motherboard.socket') || !scope.fields.includes('motherboard.chipset') ||
      Object.keys(r).some(k => !keys.includes(k)) || !exact(r.cpuMpn) || !/\d/.test(r.cpuMpn) ||
      !exact(r.stepping) || !literal(r.socket) || !literal(r.chipset) || !exact(r.bios) ||
      !['boxed','tray'].includes(String(r.package)) || typeof r.package !== 'string' || typeof r.supported !== 'boolean') return null;
    if ('dimmMpn' in r || 'population' in r || 'mode' in r) {
      if (!exact(r.dimmMpn) || !/\d/.test(r.dimmMpn) || typeof r.population !== 'number' ||
        !Number.isInteger(r.population) || r.population < 1 || r.population > 256 || !literal(r.mode)) return null;
    }
    if ('laterBios' in r && (!Array.isArray(r.laterBios) || !r.laterBios.length || r.laterBios.length > 256 ||
      !r.laterBios.every(exact) || r.laterBios.includes(r.bios) || new Set(r.laterBios).size !== r.laterBios.length)) return null;
    return r as unknown as Combination;
  },
  key: r => JSON.stringify([partKey(r), r.cpuMpn, r.package, r.stepping, r.socket, r.chipset, r.bios,
    r.dimmMpn, r.population, r.mode]),
};

import { readTable } from './table.js';
export type Installation = Omit<Combination, 'supported' | 'laterBios'>;

// Read the active, unexpired table on every call. A positive memory result
// describes the named mode alone and never supplies an absent CPU decision.
export function assessBoard(dir: string, target: Installation, now: number) {
  const active = readTable(boards, dir, now);
  const unknown = (reason: string) => ({ status: 'unknown' as const, reason, evidence: [] });
  if (!active) return unknown('missing-table');
  const { rows, scope } = active.table;
  const relevant = rows.filter(r => partKey(r) === partKey(target));
  if (!relevant.length) return unknown('unlisted-revision');
  const same = relevant.filter(r => r.cpuMpn === target.cpuMpn && r.package === target.package &&
    r.stepping === target.stepping && r.socket === target.socket && r.chipset === target.chipset &&
    r.dimmMpn === target.dimmMpn && r.population === target.population && r.mode === target.mode);
  if (!same.length) return unknown('unlisted-combination');
  const evidence = same.filter(r => r.bios === target.bios || r.laterBios?.includes(target.bios));
  if (!evidence.length) return unknown('undocumented-firmware');
  const supported = new Set(evidence.map(r => r.supported));
  return { status: supported.size > 1 ? 'unknown' : supported.has(true) ? 'compatible' : 'incompatible',
    reason: supported.size > 1 ? 'disputed' : 'documented', evidence,
    source: scope.source, edition: scope.edition, verifiedMs: scope.verifiedMs, license: scope.license };
}
