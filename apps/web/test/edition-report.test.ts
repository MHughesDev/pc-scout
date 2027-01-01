import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referenceRows } from '../src/lib/edition-report.js';

test('independent release failures keep the remaining coverage and never imply zero', async () => {
  const r = await referenceRows(async url => {
    assert.match(url, /^\/api\//);
    if (url.startsWith('/api/specifications/pci?')) return { coverage: { keys: 34, matched: 33, unknown: 1, ambiguous: 0 } };
    if (url.startsWith('/api/benchmarks/blender?')) return { available: false };
    throw Error('unavailable');
  });
  assert.ok(r.incomplete);
  assert.ok(r.missing.includes('/api/specifications/usb'));
  assert.equal(r.entries.find(([name]) => name?.startsWith('PCI ·'))?.[1], '34');
  assert.equal(r.entries.find(([name]) => name?.startsWith('USB ·'))?.[1], undefined);
  assert.equal(r.entries.find(([name]) => name === 'Blender · operator release')?.[2], 'No local release selected');
});

test('a retained-window omission suppresses unsupported gap claims and overlapping reports stay separate', async () => {
  const r = await referenceRows(async url => {
    if (url.startsWith('/api/market/catalog?')) return { total: 1, observations: 4, excluded: 0, omitted: 2,
      dates: ['2027-01-08', '2027-01-01'] };
    if (url.startsWith('/api/market/hdd-index?')) return { coverage: {
      cells: 22, dates: ['2027-01-03','2027-01-01'], medians: 21, lowComparisons: 0, conflicts: 1 } };
    if (url.startsWith('/api/benchmarks/blender?')) return { available: true,
      release: { eligible: 4000, published: '2027-01-01' }, comparison: { shared: 2000, changed: 1 } };
    throw Error();
  });
  assert.deepEqual(r.holes, ['HDDHunt 2027-01-02']);
  assert.equal(r.entries.find(([name]) => name === 'Blender · operator release')?.[1], '4,000');
  assert.equal(r.entries.find(([name]) => name === 'Blender · submissions')?.[1], '2,000');
});

test('model histories show capture dates, exclusions and potential overlap independently of catalog totals', async () => {
  const r = await referenceRows(async url => {
    if (url.startsWith('/api/market/catalog?')) return {
      date:'2027-01-01', dates:['2027-01-01'], total:5, observations:5, excluded:0, ignored:0, omitted:0 };
    if (url.startsWith('/api/market/histories?')) return { date:'2027-01-03', dates:['2027-01-03','2027-01-01'],
      raw:23, groups:10, observations:15, discovery:2, conflicts:3, missingMethod:1, duplicates:2,
      overlap:{possible:4, dates:['2027-01-01'], incomplete:false} };
    throw Error();
  });
  const row = (label: string) => r.entries.find(([name]) => name === 'TechFuelHQ · ' + label);
  assert.equal(row('daily asks')?.[1], '5');
  assert.equal(row('model group prices')?.[1], '15');
  assert.match(row('model group prices')?.[2] ?? '', /10 groups · 2 UTC days through 2027-01-03/);
  assert.equal(row('excluded group records')?.[1], '8');
  assert.match(row('excluded group records')?.[2] ?? '', /2 discovery only · 3 conflicts · 1 missing method · 2 repeats/);
  assert.equal(row('possible catalog overlaps')?.[1], '4');
  assert.match(row('possible catalog overlaps')?.[2] ?? '', /1 shared UTC day · .*identity unconfirmed/);
  assert.deepEqual(r.holes,['TechFuelHQ model groups 2027-01-02']);
});

test('no shared catalog days leaves model overlap unmeasured', async () => {
  const report = await referenceRows(async url => {
    if (url.startsWith('/api/market/histories?')) return { date:'2027-01-01', dates:['2027-01-01'],
      raw:1, groups:1, observations:1, discovery:0, conflicts:0, missingMethod:0, duplicates:0,
      overlap:{possible:0, dates:[], incomplete:true} };
    throw Error();
  });
  const row = report.entries.find(([name]) => name === 'TechFuelHQ · possible catalog overlaps');
  assert.equal(row?.[1], undefined);
  assert.equal(row?.[2], 'No shared dates to compare · partial catalog');
});
