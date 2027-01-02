import type { Claim } from '../claims/stage.js';
import { uniqueFields, type Kit } from './kits.js';

const operating = new Set(['memory.speedMTs','memory.timings','memory.voltageV','memory.cas','memory.profile']);

// The section is part of the key. An identical profile number in a second
// table cannot complete a partial timing tuple in the first one.
export function profiles(kit:Kit) {
  const groups = new Map<string,Claim[]>();
  for (const row of kit.claims) {
    if (!operating.has(row.field)) continue;
    const id = JSON.stringify([row.section,row.qualifier]);
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id)!.push(row);
  }
  const result = [...groups.values()].map(rows => {
    const { section,qualifier } = rows[0]!;
    const { attributes,conflicts } = uniqueFields(rows);
    const { 'memory.speedMTs':rate,'memory.voltageV':voltage,'memory.timings':timings,
      'memory.cas':cas,'memory.profile':mode } = attributes;
    const issues = [...conflicts];
    const family = /^(JEDEC|EXPO|XMP)(?:#[0-9]{1,2})?$/.exec(qualifier)?.[1];
    if (!family || mode !== family) issues.push('unconfirmed-profile');
    if (typeof rate !== 'number' || !Number.isSafeInteger(rate) || typeof voltage !== 'number') {
      issues.push('missing-rate-or-voltage');
    }
    if (typeof timings !== 'string' || !/^[1-9]\d{0,2}(?:-[1-9]\d{0,2}){3}$/.test(timings)) {
      issues.push('incomplete-primary-timings');
    } else if (cas !== undefined && cas !== Number(timings.split('-')[0])) issues.push('conflicting-cas');
    if (family && kit.claims.some(c => (!c.qualifier || c.qualifier === qualifier) &&
      c.field === 'memory.' + family.toLowerCase() && c.value === false)) issues.push('disputed-support');
    return { section, qualifier, attributes, issues };
  });
  const seen = new Map<string,Set<string>>();
  for (const p of result) {
    if (!seen.has(p.qualifier)) seen.set(p.qualifier,new Set());
    seen.get(p.qualifier)!.add(JSON.stringify(Object.entries(p.attributes).sort(([a],[b])=>a.localeCompare(b))));
  }
  for (const p of result) if (seen.get(p.qualifier)!.size > 1) p.issues.push('disputed-profile');
  return result;
}
