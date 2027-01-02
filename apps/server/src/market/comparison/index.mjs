import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const profiles = new Map([['geizhals-de','DE/EUR'], ['geizhals-at','AT/EUR'],
  ['pricespy-uk','GB/GBP'], ['pricerunner-uk','GB/GBP']]);
const token = s => typeof s === 'string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(s);
const day = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const compound = (...s) => JSON.stringify(s);
const bases = new Set(['unit','whole-kit','shipping-included']);

function unique(rows, checked, identity) {
  const index = new Map();
  let rejected = 0, duplicates = 0, conflicts = 0;
  for (const r of rows) {
    if (!checked(r)) { rejected++; continue; }
    const key = identity(r);
    if (!index.has(key)) index.set(key,r);
    else if (index.get(key)?.cents === r.cents) duplicates++;
    else {
      conflicts += index.get(key) === null ? 1 : 2;
      index.set(key,null);
    }
  }
  const retained = index.size - [...index.values()].filter(row => row === null).length;
  return { index, counts: { input:rows.length, rejected, duplicates, conflicts, retained } };
}

// A supplied key already names the direct merchant namespace. Never navigate
// comparison redirects, attempt title matching or promote a third-party quote.
export function reconcile({ source, review, rights, until, direct, syndicated }, today = new Date().toISOString().slice(0,10)) {
  if (!profiles.has(source) || !token(review) || rights !== 'free-local-comparison-and-history' ||
      !day(today) || !day(until) || today > until || !Array.isArray(direct) || !Array.isArray(syndicated) ||
      direct.length + syndicated.length > 100000) throw Error('Invalid comparison scope');
  const valid = r => r && profiles.get(source) === r.region + '/' + r.currency && day(r.date) && r.date <= today &&
    Number.isSafeInteger(r.cents) && r.cents > 0 && bases.has(r.basis);
  const mapped = r => token(r.seller) && token(r.item);
  const directKey = r => compound(r.region,r.currency,r.seller,r.item,r.date,r.basis);
  const a = unique(direct,r => valid(r) && mapped(r),directKey);
  const b = unique(syndicated,r => valid(r) && token(r.sourceId) &&
    (mapped(r) || (r.seller == null && r.item == null)),
    r => mapped(r) ? directKey(r) : compound(source,r.sourceId,r.date,r.basis));
  let retailerBacked = 0, anonymous = 0, exact = 0, disagreement = 0, ambiguous = 0, additional = 0;
  const dates = new Set();
  for (const [key, point] of b.index) {
    if (!point) continue;
    if (!mapped(point)) { anonymous++; continue; }
    retailerBacked++;
    if (!a.index.has(key)) { additional++; dates.add(point.date); }
    else if (!a.index.get(key)) ambiguous++;
    else if (point.cents === a.index.get(key).cents) exact++;
    else disagreement++;
  }
  return { source, review, direct:a.counts, syndicated:b.counts, retailerBacked, anonymous,
    exact, disagreement, ambiguous, additional, incrementalDates:[...dates].sort(), directAdditions:0 };
}

const units = new Map([['cpu',''], ['gpu',''], ['gpu-launch','% over launch price'],
  ['ddr4','$/GB'], ['ddr5','$/GB'], ['hdd','$/TB'], ['nvme','$/TB']]);
export function indices({ index, from = '2026-10-01', through = '2026-12-27' } = {}) {
  if (!units.has(index) || !day(from) || !day(through) || through < from) throw Error('Invalid comparator');
  const text = readFileSync(new URL('pricify-indices.csv',import.meta.url),'utf8').replaceAll('\r\n','\n');
  if (createHash('sha256').update(text).digest('hex') !== '35b48565ae1e5751c1a1f02a77871605ca564bf79a6d0b8383f3b70dafe36305')
    throw Error('Unreviewed price indices');
  const cells = new Set(), rows = [];
  for (const line of text.trimEnd().split('\n').slice(1)) {
    const [id,name,unit,date,value,level,measured] = line.split(',');
    const key = compound(id,date);
    if (cells.has(key) || unit !== units.get(id) || !day(date) || !/^\d+$/.test(measured) ||
        (id === 'gpu-launch' ? value !== '' : !(Number(value) > 0)) ||
        (unit ? !level || !Number.isFinite(Number(level)) : level !== '')) throw Error('Invalid index row');
    cells.add(key);
    if (index === id && date >= from && date <= through) rows.push({ name, date, unit:unit || null,
      chained:value ? Number(value) : null, level:level ? Number(level) : null, measured:Number(measured) });
  }
  return { publisher:'Pricify (pricify.ai)', url:'https://pricify.ai', license:'CC BY 4.0',
    revision:'9da85f23a3f9847f5141842992456ae1d9aedae0', cells:cells.size, index, rows };
}
