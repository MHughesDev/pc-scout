import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { bundleCatalog, parseCatalog } from '../src/market/catalog/parse.js';

const file = readFileSync(new URL('../src/market/catalog/2027-01-01.csv', import.meta.url));
const [header, first, second] = file.toString().split('\n') as [string, string, string];
const now = Date.parse('2027-01-01T00:00:00Z');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function parse(text: string) {
  const bytes = Buffer.from(text);
  return parseCatalog(bytes, hash(bytes), now);
}

test('the credited January release preserves prices, source specifications and distinct model identities', () => {
  const release = bundleCatalog();
  assert.equal(release.date, '2027-01-01');
  assert.equal(release.sha256, 'fe0e7820d89fee4474ccd8d77da0ad60c4c98857e4908468c4dad6b0145ea938');
  assert.equal(release.rows.length, 209);
  assert.equal(release.excluded, 1);
  assert.equal(new Set(release.rows.map(r => r.item)).size, 209);
  assert.equal(new Set(release.rows.map(r => r.mpn)).size, 209);
  assert.deepEqual(['ssd', 'hdd', 'psu', 'gpu', 'ram'].map(c =>
    release.rows.filter(r => r.category === c).length), [50, 24, 44, 46, 45]);
  assert.ok(!release.rows.some(r => r.item === 'N82E16822108832'));
  assert.equal(release.rows[0]!.cents, 34899);
  assert.deepEqual(release.rows[0]!.specs, ['4TB', 'SATA', '2.5-inch']);
  const kit = release.rows.find(r => r.mpn === 'GAOG432GB3200C18ADC')!;
  assert.equal(kit.category, 'ram');
  assert.deepEqual(kit.specs, ['32GB (2x16GB)', 'DDR4-3200 CL18', 'CL18']);
  assert.equal(kit.url, 'https://www.newegg.com/p/' + kit.item);
});

test('validate exact bytes before decoding and accept only a complete, single-day publication', () => {
  const malformed = Uint8Array.of(0xff);
  assert.throws(() => parseCatalog(malformed, hash(file), now), /checksum/);
  assert.throws(() => parseCatalog(malformed, hash(malformed), now), TypeError);
  assert.throws(() => parseCatalog(new Uint8Array(1024 * 1024 + 1), hash(file), now), /size/);
  assert.throws(() => parseCatalog(file, hash(file), now - 1), /date/);
  assert.throws(() => parse(header));
  assert.throws(() => parse(header.replace('price_usd', 'price_eur') + '\n' + first));
  assert.throws(() => parse(header + '\n' + first + '\n' + second.replace('2027-01-01', '2026-12-31')), /mixed/);
  assert.throws(() => parse(header + '\n' + first.replace('2027-01-01', '2026-02-29')), /date/);
  assert.throws(() => parse(header + '\n' + (first + '\n').repeat(2001)), /row count/);
  const quoted = parse(header + '\r\n' + second.replace('TEAMGROUP', '"Brand ""X"""') + '\r\n');
  assert.equal(quoted.rows[0]!.brand, 'Brand "X"');
  assert.match(quoted.rows[0]!.title, /SSD, Speed/);
});

test('malformed CSV, conflicting item URLs, unsupported units, duplicates and unsafe amounts reject the release', () => {
  const prefix = header + '\n' + second + '\n';
  for (const bad of [
    first.replace('TEAMGROUP', '"brand"x'), first.replace('TEAMGROUP', 'a"b'),
    first.replace('TEAMGROUP', ''), first.replace('TEAMGROUP', 'a\0b'), first.replace('TEAMGROUP', 'a'.repeat(65)),
    first.replace('TEAMGROUP', '"unclosed'), first.replace('TEAMGROUP', '"line\nbreak"'),
    first + ',extra', first.slice(0, first.lastIndexOf(',')), first + '?aff=unknown',
    first.replace('www.newegg.com', 'www.newegg.com.example'), first.replace('/p/N82E16820985047', '/p/N82E16820985046'),
    first.replaceAll('N82E16820985047', '9SI123456789012'), first.replace('nvme_ssd', 'unknown'),
    first.replace('USD/TB', 'EUR/TB'), first.replace('349.99', 'N/A'),
    ...['0.00', '-1.00', '01.20', '1e3', '0.001', '19', '100000.00'].map(v => first.replace('348.99', v)),
  ]) assert.throws(() => parse(prefix + bad));
  assert.throws(() => parse(prefix + first.replaceAll('N82E16820985047', 'N82E16820985045')), /duplicate/);
  assert.throws(() => parse(prefix + first.replace('T253TY004T0C101', 't253x7004t0c101')), /duplicate/);
});

test('HAT family and capacity disagreements stay out of history even when the first model agrees', () => {
  const row = file.toString().split('\n').find(s => s.includes('HAT3310-16T,'))!;
  const prefix = header + '\n' + first + '\n';
  assert.equal(parse(prefix + row).excluded, 0);
  for (const replacement of ['HAT3320-16T', 'HAT3310-12T']) {
    assert.equal(parse(prefix + row.replace('HAT3310-16T', replacement)).excluded, 1);
  }
});
