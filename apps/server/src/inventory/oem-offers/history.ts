import { oemEdition, type OemFile } from './quote.js';

export function compareOem(first: OemFile, second: OemFile, now = Date.now()) {
  const a = oemEdition(first, now), b = oemEdition(second, now);
  if (a.source !== b.source || a.supplier !== b.supplier || b.time < a.time) throw new Error('Different quote series');
  const replay = a.time === b.time;
  if (replay && JSON.stringify(a.rows) !== JSON.stringify(b.rows)) throw new Error('Conflicting edition');
  const before = new Map(a.rows.map(row => [row.key,row]));
  const families = new Set(a.rows.map(row => row.family));
  let changedBom = 0, reissued = 0, newFamily = 0, changedPrice = 0, unchanged = 0, withheld = 0;
  for (const row of b.rows) {
    const prior = before.get(row.key);
    if (!prior) {
      if (families.has(row.family)) reissued++;
      else newFamily++;
      continue;
    }
    before.delete(row.key);
    if (row.family !== prior.family || row.type !== prior.type ||
        JSON.stringify(row.selections) !== JSON.stringify(prior.selections)) changedBom++;
    else if (prior.cents === null || row.cents === null) withheld++;
    else if (prior.cents !== row.cents) changedPrice++;
    else unchanged++;
  }
  const valid = b.rows.filter(row => row.cents !== null);
  return { source:b.source, from:first.observedAt, through:second.observedAt, replay,
    input:b.rows.length, selectedTotals:valid.length, addedEvidence:replay ? 0 :valid.length,
    starting:b.rows.filter(r => r.reason === 'starting').length, outsideWindow:b.rows.filter(r => r.reason === 'outside-window').length,
    barebones:valid.filter(r => r.type === 'barebones').length, memory:valid.filter(r => r.memory).length,
    storage:valid.filter(r => r.storage).length, power:valid.filter(r => r.power).length,
    allThree:valid.filter(r => r.storage && r.power && r.memory).length,
    changedBom, reissued, newFamily, absent:before.size, changedPrice, unchanged, withheld };
}
