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

export function schedules(editions, { asOf, buyer, units }, today = new Date().toISOString().slice(0,10)) {
  if (!day(asOf) || !day(today) || asOf > today || !quantity(units) || ![...buyers.values()].includes(buyer) ||
      !Array.isArray(editions) || editions.length > 1000) throw Error('Invalid schedule query');
  const history = new Map(), offers = [];
  let input = 0, replayLines = 0, withheld = 0, duplicateLines = 0, amendments = 0, retained = 0;
  for (const e of editions) {
    const checked = inspect(e,today);
    input += e.lines.length;
    if (input > 50000) throw Error('Schedule limit exceeded');
    const contract = key(e.program,e.contract,e.manufacturer);
    const versions = history.get(contract) ?? [];
    const previous = versions.find(v => v.e.amendment === e.amendment || v.e.effective === e.effective);
    if (previous) {
      if (!isDeepStrictEqual(previous.e,e)) throw Error('Conflicting amendment');
      replayLines += e.lines.length;
      continue;
    }
    withheld += checked.withheld;
    duplicateLines += checked.duplicates;
    retained += e.lines.length - checked.withheld - checked.duplicates;
    versions.push({e,...checked});
    history.set(contract,versions);
    amendments++;
  }
  const revisions = [];
  for (const versions of history.values()) {
    versions.sort((a,b) => a.e.effective.localeCompare(b.e.effective));
    const selected = versions.filter(({e}) => e.effective <= asOf && e.published <= asOf).at(-1);
    for (const v of versions) {
      const {e} = v;
      const active = selected === v && asOf <= e.ends && e.buyer === buyer;
      const scope = {program:e.program, contract:e.contract, manufacturer:e.manufacturer,
        amendment:e.amendment, effective:e.effective, published:e.published, ends:e.ends, review:e.review};
      revisions.push({...scope,active,withheld:v.withheld});
      if (!active) continue;
      for (const list of v.tiers.values()) {
        const line = list.find(t => t.minimum <= units && units <= (t.maximum ?? Infinity));
        if (!line) continue;
        const {code,configuration,services,cents,basis,minimum,maximum} = line;
        offers.push({...scope,code,configuration,services,cents,basis,minimum,maximum,
          currency:'USD',unit:'each',hardwareOnly:services.length === 0});
      }
    }
  }
  return { input, retained, replayLines, duplicateLines, withheld, contracts:history.size,
    amendments, revisions, priceable:offers.length, offers };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { readFileSync, statSync } = await import('node:fs');
  const [file, asOf, buyer, units, ...extra] = process.argv.slice(2);
  const st = statSync(file);
  if (!st.isFile() || st.size > 8_000_000 || !/^\d+$/.test(units) || extra.length) throw Error('Invalid input');
  const entries = JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(readFileSync(file)));
  console.log(JSON.stringify(schedules(entries,{asOf,buyer,units:Number(units)})));
}
