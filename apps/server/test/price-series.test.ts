import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, parseSeries, publication, source } from '../src/market/histories/release.js';

const now = Date.parse('2027-01-01');
const { header, method, csv, identifier, page } = source('ram');
const row = '2027-01-01,kit-a,Test 32GB,32,"DDR5, 2x16GB",Newegg listing (seller not stated),99.9,3.12,retailer_feed';
const bytes = (...data: string[]) => Buffer.from([header, ...data].join('\n') + '\n');
function parse(...data: string[]) {
  const file = bytes(...data);
  return parseSeries('ram', file, { count: data.length, sha256: digest(file), through:'2027-01-01', version:'1.0.0',
    methods: new Map([['2027-01-01', 2], ['2026-12-30', 1]]) }, now);
}
const html = '<script type="application/ld+json">' + JSON.stringify({
  '@type': 'Dataset', identifier: [identifier, { propertyID: 'DOI' }], url: page,
  isAccessibleForFree: true, license: 'https://creativecommons.org/licenses/by/4.0/',
  distribution: [{ contentUrl: csv, encodingFormat: 'text/csv' }],
  temporalCoverage: '2026-12-30/2027-01-01', version: '1.0.0',
}) + '</script><code>' + new URL(csv).pathname +
  '</code> (1.0 KB · 1 rows)</span> <code class=v3-dataset-cite__sha>' + digest(bytes(row)) + '</code>' +
  '<tr><th scope=row>2027-01-01</th><td>1 / 2</td><td>$3.12</td><td><code>' + method + '2</code></td></tr>';

test('published history needs one matching dataset, accessible license, file, dated method and checksum', () => {
  const meta = publication('ram', html, now);
  assert.equal(meta.methods.get('2027-01-01'), 2);
  assert.equal(parseSeries('ram', bytes(row), meta, now).rows[0]![4], 9990);
  for (const bad of [html + html, html.replace('by/', 'by-nc/'), html.replace('true', 'false'),
    html.replace('text/csv','application/json'),html.replace(csv, csv + '?query'),
    html.replace(identifier,'other'), html.replace(method, 'other-v'), html.replace('sha>', 'other>')]) {
    assert.throws(() => publication('ram', bad, now));
  }
  assert.throws(() => publication('ram', html, now - 1));
  assert.throws(() => parseSeries('ram', bytes(row + ',extra'), meta, now), /checksum/);
  assert.throws(() => parseSeries('ram', bytes(row), { ...meta, count: 2 }, now), /headers or count/);
});

test('retain method changes without promoting discovery results, repeats, unlinked days or wrong kit sizes', () => {
  const result = parse(row, row, row.replace('2027-01-01','2026-12-30'), row.replace('2027-01-01','2026-12-31'),
    row.replace('retailer_feed', 'discovery_only'), row.replace('kit-a','kit-b').replace('2x16GB','1x16GB'));
  assert.deepEqual(result.rows, [['2027-01-01','kit-a',2,0,9990],['2026-12-30','kit-a',1,0,9990]]);
  assert.deepEqual(result.titles,['DDR5, 2x16GB']);
  assert.deepEqual([result.duplicates,result.conflicts,result.discovery,result.missingMethod], [1,1,1,1]);
  assert.throws(() => parse(row, row.replace('99.9','200')), /conflicting group day/);
  assert.throws(() => parse(row, row.replace('2027-01-01','2026-12-30').replace('Test', 'Other')), /reused group/);
});

test('reject manipulated amounts, bad dates, malformed CSV and unrecognized feed status', () => {
  for (const bad of [row.replace('99.9','0'),row.replace('99.9','98.125'),row.replace('99.9','1e2'),
    row.replace('2027-01-01','2027-02-31'),row.replace('2027-01-01','2027-01-02'),
    row.replace('retailer_feed','sold'),row.replace('Newegg','seller'),row.replace('DDR5','DDR4'),
    row.replace('DDR5','"'),row.replace('DDR5','\u202e'),row + ',']) assert.throws(() => parse(bad));
});
