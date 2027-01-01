import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type CatalogEntry = {
  item: string;
  category: 'ssd' | 'hdd' | 'psu' | 'gpu' | 'ram';
  brand: string;
  title: string;
  mpn: string;
  cents: number;
  specs: string[];
  url: string;
};
export type CatalogRelease = { date: string; sha256: string; rows: CatalogEntry[]; excluded: number };

const digest = 'fe0e7820d89fee4474ccd8d77da0ad60c4c98857e4908468c4dad6b0145ea938';
const header = 'capture_date_utc,category,newegg_item_number,brand,model,mpn,price_usd,retail_price_usd,' +
  'unit_metric,unit_metric_label,spec_primary,spec_secondary,spec_tertiary,quality_badge,newegg_item_url';
// Publisher buckets include SATA drives under nvme_ssd and DDR4 kits under ddr5_ram.
const groups = new Map<string, [CatalogEntry['category'], string]>([
  ['nvme_ssd', ['ssd', 'USD/TB']], ['nas_hdd', ['hdd', 'USD/TB']], ['atx31_psu', ['psu', 'USD/100W']],
  ['desktop_gpu', ['gpu', 'Street vs MSRP %']], ['ddr5_ram', ['ram', 'USD/GB']],
]);

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('Invalid catalog ' + reason);
}

// One physical line per product. Quoted fields may contain commas and doubled
// quotes. Reject trailing characters after a closing quote and all control text.
export function fields(line: string, columns = 15) {
  const values: string[] = [];
  const token = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy;
  do {
    const match = token.exec(line);
    check(match && values.length < columns, 'CSV');
    const value = match[1] !== undefined ? match[1].replaceAll('""', '"') : match[2]!;
    check(value && value.length <= 240 && value === value.trim() &&
      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value), 'field');
    values.push(value);
    if (match[3] !== ',') break;
  } while (true);
  check(values.length === columns, 'column count');
  return values;
}

export function cents(value: string) {
  check(/^(?:0|[1-9]\d{0,4})\.\d{2}$/.test(value), 'USD amount');
  const result = Number(value.replace('.', ''));
  check(result > 0, 'USD amount');
  return result;
}

function conflictingDrive(title: string, mpn: string) {
  // A title can name both the series and the complete part. Reject conflicts
  // even when the first series in the title agrees with the supplied MPN.
  for (const match of title.matchAll(/\b(HAT\d{4})(-\d{1,3}T)?\b/gi)) {
    const expected = match[2] ? mpn : mpn.split('-')[0]!;
    if (match[0].toUpperCase() !== expected.toUpperCase()) return true;
  }
  return false;
}

export function parseCatalog(bytes: Uint8Array, sha256: string, now = Date.now()): CatalogRelease {
  check(bytes.byteLength <= 1024 * 1024, 'size');
  check(createHash('sha256').update(bytes).digest('hex') === sha256, 'checksum');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const lines = text.split(/\r?\n/, 2003);
  if (lines.at(-1) === '') lines.pop();
  check(lines.length >= 2 && lines.length <= 2001 && lines.shift() === header, 'header or row count');
  const rows: CatalogEntry[] = [];
  const items = new Set<string>();
  const parts = new Set<string>();
  let date = '';
  for (const line of lines) {
    const v = fields(line);
    if (!date) {
      date = v[0]!;
      const ms = Date.parse(date);
      check(/^\d{4}-\d{2}-\d{2}$/.test(date) && ms <= now && new Date(ms).toISOString().slice(0, 10) === date, 'date');
    }
    check(v[0] === date, 'mixed dates');
    const group = groups.get(v[1]!);
    check(group && group[1] === v[9], 'category or unit');
    const [category] = group;
    const item = v[2]!, brand = v[3]!, title = v[4]!, mpn = v[5]!, url = v[14]!;
    check(/^N82E168\d{8}$/.test(item) && url === 'https://www.newegg.com/p/' + item, 'item or URL');
    check(brand.length <= 64 && /^[a-z0-9][a-z0-9_./+ -]{1,79}$/i.test(mpn), 'identity');
    const part = (brand + '\0' + mpn).toUpperCase();
    check(!items.has(item) && !parts.has(part), 'duplicate identity');
    items.add(item);
    parts.add(part);
    const price = cents(v[6]!);
    cents(v[7]!);
    check(/^-?(?:0|[1-9]\d{0,4})\.\d{2}$/.test(v[8]!) &&
      (category === 'gpu' || Number(v[8]) > 0), 'unit metric');
    const specs = v.slice(10, 13);
    check(specs.every(s => s.length <= 80), 'specification');
    if (conflictingDrive(title, mpn)) continue;
    rows.push({ item, category, brand, title, mpn, cents: price, specs, url });
  }
  check(rows.length, 'empty release');
  return { date, sha256, rows, excluded: lines.length - rows.length };
}

export function bundleCatalog(): CatalogRelease {
  return parseCatalog(readFileSync(new URL('./2027-01-01.csv', import.meta.url)), digest);
}
