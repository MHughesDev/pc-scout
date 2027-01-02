// Historical quotes for eligible buyers only. No substitution into shopping queries.
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const buyers = new Map([['NY-OGS','NY-authorized-user'],['WA-DES','WA-usage-agreement']]);
const id = s => typeof s === 'string' && /^[\w.-]{1,80}$/.test(s);
const day = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const quantity = n => Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000;
const key = (...parts) => JSON.stringify(parts);

function inspect(e, today) {
  if (e?.permission !== 'free-local-comparison-and-history' || !id(e.review) ||
      !day(e.rightsThrough) || e.rightsThrough < today || !buyers.has(e.program) ||
      ![e.contract, e.manufacturer, e.amendment].every(id) || e.buyer !== buyers.get(e.program) ||
      ![e.begins,e.ends,e.effective,e.published].every(day) || e.begins > e.effective ||
      e.effective > e.ends || e.published > today || e.complete !== true ||
      !Array.isArray(e.lines) || e.lines.length > 5000) throw Error('Unapproved or incomplete schedule');
  const tiers = new Map();
  let duplicates = 0, withheld = 0;
  for (const row of e.lines) {
    if (!id(row?.code) || !id(row.configuration) || row.currency !== 'USD' ||
        !['unit-price','ceiling'].includes(row.basis) || row.unit !== 'each' ||
        !Number.isSafeInteger(row.cents) || row.cents < 1 || row.discountPercent != null ||
        !quantity(row.minimum) || !(row.maximum === null || (quantity(row.maximum) && row.maximum >= row.minimum)) ||
        !Array.isArray(row.services) || !row.services.every(id) || row.services.length > 32) {
      withheld++;
      continue;
    }
    const item = key(row.code,row.configuration);
    const list = tiers.get(item) ?? [];
    if (list.some(old => isDeepStrictEqual(old, row))) { duplicates++; continue; }
    if (list.some(old => old.minimum <= (row.maximum ?? Infinity) && row.minimum <= (old.maximum ?? Infinity)))
      throw Error('Overlapping contract tiers');
    list.push(row);
    tiers.set(item,list);
  }
  return { tiers, duplicates, withheld };
}
