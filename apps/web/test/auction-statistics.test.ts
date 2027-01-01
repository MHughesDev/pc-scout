import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { statistics } from '../../../scripts/auction-statistics.mjs';

const day = '2027-01-01';
const first = 'electronics,MO,2026-12,5,100,200,300';
function input(items: boolean, rows: string[]) {
  const name = items ? 'sold-items' : 'price-index';
  const header = items ? 'item,month,sold_count,median_cents,average_cents'
    : 'category,state,month,sold_count,p25_cents,median_cents,p75_cents';
  return {
    csv: Buffer.from([header, ...rows].join('\r\n')),
    headers: 'HTTP/2 200\r\ncontent-type: text/csv; charset=utf-8\r\n' +
      'Content-Disposition: attachment; filename="bidprowl-' + name + '.csv"\r\n' +
      'x-license: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)\r\n',
  };
}
const items = input(true, ['macbook,2026-12,3,400,999', 'diamond-ring,2026-12,6,310,740']);

test('research CSV selection keeps medians distinct from averages and quantiles and preserves unknown geography', () => {
  const index = input(false, [first, first.replace(',MO,', ',,'), first.replace('electronics', 'vehicles')]);
  const data = statistics(index, items, day);
  assert.equal(data.families.excluded, 1);
  assert.equal(data.electronics.excluded, 1);
  assert.deepEqual(data.electronics.cells[0], { state: 'MO', month: '2026-12', count: 5, p25: 100, median: 200, p75: 300 });
  assert.equal(data.electronics.cells[1].state, null);
  assert.deepEqual(data.families.cells[0], { item: 'macbook', month: '2026-12', count: 3, median: 400, average: 999 });
});

test('missing rights, redirects, changed headers, duplicate cells or malformed figures cannot create a publication', () => {
  const index = input(false, [first]);
  for (const headers of ['', items.headers.replace('CC BY', 'CC BY-NC'), items.headers.replace('200', '302'),
    items.headers + '\r\nHTTP/2 403\r\n', index.headers]) {
    assert.throws(() => statistics(index, { ...items, headers }, day));
  }
  for (const row of [first, first.replace('MO', 'SC,III'), first.replace('MO', 'XX'), first.replace('2026-12', '2027-02'),
    first.replace('2026-12', '2026-13'), first.replace('MO', 'SC').replace('100', '201'),
    first.replace('MO', 'SC').replace(',5,', ',0,'), first.replace('MO', 'SC').replace('100', '0.2')]) {
    assert.throws(() => statistics(input(false, [first, row]), items, day));
  }
  assert.throws(() => statistics(index, items, '2026-02-29'));
  assert.throws(() => statistics(index, input(true, ['macbook,2026-12,3,400,999', 'macbook,2026-12,3,400,800']), day));
  assert.throws(() => statistics({ ...index, csv: Buffer.alloc(1_000_001) }, items, day));
});

test('January publication reconciles every cell, no manufactured lot or product joins', () => {
  const data = JSON.parse(readFileSync(new URL('../src/data/bidprowl-statistics.json', import.meta.url), 'utf8'));
  assert.equal(data.captured, day);
  assert.match(data.attribution, /BidProwl/);
  assert.equal(data.license, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(data.units, 'USD cents');
  const { electronics, families } = data;
  assert.equal(electronics.sha256, '46f01a306e2f0a9cdfa440e99cee84f40e10d7d90b15c946d1485e0a5ea6f5ac');
  assert.equal(families.sha256, 'ecf08f753c883368b22fbaf895e7385fa0b48a89dde63449f5a5bc03e40b1035');
  for (const [source, total, retained, key, fields] of [
    [electronics, 2018, 154, 'state', ['state', 'month', 'count', 'p25', 'median', 'p75']],
    [families, 345, 24, 'item', ['item', 'month', 'count', 'median', 'average']],
  ] as const) {
    assert.equal(source.rows, total);
    assert.equal(source.cells.length, retained);
    assert.equal(source.excluded + retained, total);
    const seen = new Set();
    for (const row of source.cells) {
      assert.deepEqual(Object.keys(row), fields);
      assert.ok(row.month <= day.slice(0, 7));
      assert.ok(row.count > 0 && row.median > 0);
      assert.ok(key === 'state' ? row.p25 <= row.median && row.median <= row.p75 : row.average > 0);
      seen.add(row[key] + '/' + row.month);
    }
    assert.equal(seen.size, retained);
  }
  assert.equal(electronics.cells.filter((x: {state: string | null}) => x.state == null).length, 4);
});

test('drill-downs preserve units, publisher counts, gaps and partial months without pooling raw sales', async () => {
  const { researchRows, displayCents } = await import('../src/lib/auction-statistics.js');
  const data = JSON.parse(readFileSync(new URL('../src/data/bidprowl-statistics.json', import.meta.url), 'utf8'));
  const regional = researchRows(data, true, 'MO', '');
  assert.equal(regional.rows.length, 4);
  assert.ok(regional.rows[0]?.partial);
  assert.equal(regional.rows[0]?.count, 5);
  assert.equal(regional.rows[1]?.partial, false);
  assert.equal(regional.rows[1]?.month, '2026-12');
  assert.equal(displayCents(regional.rows[1]!.median), '$10.00');
  assert.equal(researchRows(data, true, 'Region unspecified', '').rows.length, 4);
  assert.equal(researchRows(data, true, 'AK', '2027-01').rows.length, 0);
  assert.equal(researchRows(data, false, '', '').labels.length, 8);
  const tracked = researchRows(data, false, 'Computer monitor', '2026-10');
  assert.equal(tracked.rows.length, 1);
  assert.equal(tracked.rows[0]?.median, 4200);
  assert.ok(tracked.rows[0] && !('p25' in tracked.rows[0]));
  assert.equal(researchRows(data, false, 'Computer monitor', '2027-01').rows.length, 0);
});
