import { current } from '../claims/store.js';
import { exact } from '../claims/scope.js';
import type { Claim } from '../claims/stage.js';

export function uniqueFields(claims: Claim[]) {
  const values = new Map<string,Claim['value']>();
  const conflicts = new Set<string>();
  for (const c of claims) {
    if (values.has(c.field) && values.get(c.field) !== c.value) conflicts.add(c.field);
    values.set(c.field,c.value);
  }
  for (const key of conflicts) values.delete(key);
  return { attributes:Object.fromEntries(values), conflicts:[...conflicts] };
}

export function kits(dir:string, now:number) {
  const release = current(dir,now);
  if (!release || release.edition.scope.category !== 'memory') throw Error('memory-edition-required');
  const { scope,claims } = release.edition;
  const groups = new Map<string,Claim[]>();
  for (const c of claims) {
    const key = JSON.stringify([c.mpn,c.revision]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(c);
  }
  return [...groups.values()].map(items => {
    const {mpn,revision} = items[0]!;
    const { attributes,conflicts } = uniqueFields(items.filter(c => !c.qualifier));
    const unit = attributes['memory.saleUnit'];
    const [modules,gb,total] = ['memory.modules','memory.moduleGB','memory.totalGB'].map(k => attributes[k]);
    const module = attributes['memory.moduleMpn'];
    const reasons = [...conflicts];
    if (typeof modules !== 'number' || typeof gb !== 'number' || typeof total !== 'number') reasons.push('missing-layout');
    else if (modules * gb !== total) reasons.push('disputed-total');
    if (unit !== 'module' && unit !== 'kit') reasons.push('unknown-unit');
    if (unit === 'module' && (modules !== 1 || (module !== undefined && module !== mpn))) reasons.push('disputed-module');
    if (module !== undefined && !exact(module)) reasons.push('invalid-module-mpn');
    return { active:release.active, source:scope.source, license:scope.license, attribution:scope.attribution,
      edition:scope.edition, maker:scope.maker, mpn, revision, unit, attributes, reasons,
      claims:items, compatibility:scope.uses.includes('compatibility') };
  });
}
export type Kit = ReturnType<typeof kits>[number];
