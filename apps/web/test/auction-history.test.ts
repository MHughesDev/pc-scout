import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildArchive, columns, compareEditions, serialize } from '../../../scripts/auction-archive.mjs';
import {
  defaultBidFilters, lotUrl, matchingLots, sourceUrl, type AuctionArchiveData,
} from '../src/lib/auction-history.js';

const snapshot = JSON.parse(readFileSync(new URL('../src/data/gsa-archive.json', import.meta.url), 'utf8'));
const archive: AuctionArchiveData = snapshot;
const manifest = {
  schemaVersion: '1.0', coverage: { source: 'gsa', country: 'US' },
  publisher: 'GovAuctions (https://govauctions.app)', columns: columns.split(','),
  license: 'CC-BY-4.0', generatedAt: '2026-08-01', rowCount: 1,
};
const license = 'CC BY 4.0 GovAuctions https://creativecommons.org/licenses/by/4.0/';
const revision = 'a'.repeat(40);
const url = 'https://www.gsaauctions.gov/auctions/preview/';
function row(seq: number, changes: Record<string, string> = {}) {
  const fields = {
    id: 'gsa-test-' + seq, title: 'Laptop', category: 'electronics', condition: 'As-is', seller_type: 'federal',
    state: 'MO', city: 'Town', zip: '', currency: 'USD', starting_bid: '77', current_or_final_bid: '120.50',
    bid_count: '3', buyer_premium_pct: '0', sold: 'true', ended_at: '2026-07-31', source_url: url + seq, ...changes,
  };
  return Object.values(fields).join(',');
}
function parse(rows: string[]) {
  return buildArchive([columns, ...rows].join('\r\n') + '\r\n', { ...manifest, rowCount: rows.length },
    license, revision, '2026-12-01');
}

test('a whole lot keeps its last bid, numeric listing ID and day precision only', () => {
  const copy = parse([
    row(1, { title: '"8 Dell laptops,\r\nmodel ""A"""' }),
    row(2, { current_or_final_bid: '', starting_bid: '25' }),
    row(3, { bid_count: '0' }),
    row(4, { ended_at: '2026-08-01' }),
    row(5, { ended_at: '2026-02-30' }),
    row(6, { currency: 'CAD' }),
    row(7, { source_url: url + '7?key=discard' }),
    row(8, { current_or_final_bid: '0' }),
    row(9, { source_url: 'https://www.gsaauctions.gov.invalid/auctions/preview/9' }),
    row(10, { source_url: 'https://tracker.invalid' }),
    row(11, { title: 'Laptop battery' }),
    row(12, { title: 'Commercial food server' }),
    row(13, { title: 'Patient monitor' }),
    row(14, { title: 'Truck RAM 1500' }),
  ]);
  assert.deepEqual(copy.lots, [{
    id: 'gsa-test-1', title: '8 Dell laptops, model "A"', page: '1', group: 'Laptops',
    state: 'MO', city: 'Town', condition: 'As-is', ended: '2026-07-31', usd: 120.5, bids: 3,
  }]);
  assert.deepEqual(copy.excluded, { other: 4, noBid: 3, date: 2, invalid: 4 });
  assert.deepEqual(JSON.parse(serialize(copy)), copy);
});

test('fail closed on changed publisher, license, provenance, truncation, duplicate identity and malformed CSV', () => {
  const raw = columns + '\n' + row(1);
  assert.throws(() => buildArchive(raw, { ...manifest, publisher: 'other' }, license, revision));
  assert.throws(() => buildArchive(raw, manifest, 'unverified', revision));
  assert.throws(() => buildArchive(raw, manifest, license, 'main'));
  assert.throws(() => buildArchive(raw, { ...manifest, rowCount: 2 }, license, revision));
  assert.throws(() => buildArchive(raw, manifest, license, revision, '2026-07-01'));
  assert.throws(() => parse([row(1), row(1)]));
  assert.throws(() => parse([row(1), row(2, { source_url: url + '1' })]));
  assert.throws(() => parse([row(1), row(2, { title: '"broken' })]));
  assert.throws(() => parse([row(1), row(2) + ',extra']));
  assert.throws(() => parse([row(1, { title: 'Office chair' })]));
  assert.equal(lotUrl('../tracker'), undefined);
  assert.equal(sourceUrl('main'), undefined);
});

test('the real bundle reconciles to the source and cannot represent active offers or confirmed sales', () => {
  const { lots } = archive;
  const omitted = Object.values(snapshot.excluded as Record<string, number>).reduce((n, v) => n + v, 0);
  const all = [...lots, ...archive.openings];
  assert.equal(all.length + omitted, archive.sourceRows);
  assert.equal(new Set(all.map(l => l.id)).size, all.length);
  assert.equal(new Set(all.map(l => l.page)).size, all.length);
  assert.equal(lots.length, 1013);
  assert.equal(archive.openings.length, 169);
  assert.ok(all.every(lot => lot.city && lot.condition === 'As-is'));
  assert.ok(archive.openings.every((lot, i) => lot.openingUsd > 0 && lot.bids === 0 && !('usd' in lot) &&
    lot.ended < archive.generated && lotUrl(lot.page) && (i === 0 || lot.ended <= archive.openings[i - 1]!.ended)));
  assert.ok(lots.length > 0 && sourceUrl(archive.revision));
  assert.match(snapshot.attribution, /GovAuctions/);
  assert.equal(snapshot.license, 'https://creativecommons.org/licenses/by/4.0/');
  let previous = archive.generated;
  for (const lot of lots) {
    assert.ok(lot.ended < archive.generated && lot.ended <= previous);
    previous = lot.ended;
    assert.ok(lotUrl(lot.page) && lot.usd > 0 && lot.bids > 0);
    assert.deepEqual(Object.keys(lot).sort(), ['bids', 'city', 'condition', 'ended', 'group', 'id', 'page', 'state', 'title', 'usd']);
  }
});

test('lot search combines region, title, group and ceiling without changing the original order', () => {
  const lots = parse([row(1), row(2, { title: 'Dell laptops' }), row(3, { title: 'Dell laptops', state: 'TX' }),
    row(4, { title: 'Dell Laptops', current_or_final_bid: '21' })]).lots;
  const filter = { ...defaultBidFilters, query: 'LAPTOP Dell', group: 'Laptops', state: 'MO' };
  assert.deepEqual(matchingLots(lots, { ...filter, order: 'ascending' }).map(l => l.page), ['4', '2']);
  assert.deepEqual(matchingLots(lots, { ...filter, maximum: '21' }).map(l => l.page), ['4']);
  assert.deepEqual(matchingLots(lots, { ...filter, maximum: '20.99' }), []);
  assert.deepEqual(matchingLots(lots, { ...filter, group: 'Desktops' }), []);
  assert.deepEqual(matchingLots(lots, { ...filter, query: 'gsa-test-1' }).map(l => l.page), ['1']);
  assert.deepEqual(matchingLots(lots, defaultBidFilters).map(l => l.page), ['1', '2', '3', '4']);
});

test('a new edition accounts for every prior identity, link and reported bid before promotion', () => {
  const before = parse([row(1), row(2)]);
  const after = { ...parse([row(3), row(2), row(1)]), generated: '2026-09-01', revision: 'b'.repeat(40) };
  assert.deepEqual(compareEditions(before, after),
    { added: 1, unchanged: 2, missing: 0, changed: 0, replay: false, canReplace: true });
  assert.equal(compareEditions(before, before).replay, true);
  assert.equal(compareEditions(after, before).canReplace, false);
  assert.equal(compareEditions(before, { ...after, generated: before.generated }).canReplace, false);
  assert.equal(compareEditions(before, { ...after, revision: before.revision }).canReplace, false);
  const edited = { ...after, lots: [{ ...after.lots[0], usd: 1 }, ...after.lots.slice(1)] };
  assert.equal(compareEditions(before, edited).changed, 1);
  assert.equal(compareEditions(before, edited).canReplace, false);
  const removed = { ...after, ...parse([row(2), row(3), row(4)]), generated: after.generated, revision: after.revision };
  assert.equal(compareEditions(before, removed).missing, 1);
  assert.equal(compareEditions(before, removed).canReplace, false);
  assert.throws(() => compareEditions({ ...before, sourceRows: 7 }, after), /Unreconciled/);
  assert.throws(() => compareEditions(before, { ...after, lots: [after.lots[0], ...after.lots.slice(0, 2)] }),
    /Ambiguous lot identity/);
});

test('preview is read-only, concurrent attempts stop, and failed refresh preserves last good evidence', async t => {
  const { mkdtemp, readFile, rm, writeFile, unlink } = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { installEdition } = await import('../../../scripts/install-auction-archive.mjs');
  const folder = await mkdtemp(join(tmpdir(), 'scout-auctions-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const destination = pathToFileURL(join(folder, 'gsa-archive.json'));
  const stage = new URL('./gsa-archive.pending', destination);
  const before = parse([row(1)]);
  const after = { ...parse([row(1), row(2)]), generated: '2026-09-01', revision: 'b'.repeat(40) };
  await writeFile(destination, serialize(before));
  assert.equal((await installEdition(destination, after, '--preview')).added, 1);
  await assert.rejects(installEdition(destination, after, '--check'), /differs/);
  await writeFile(stage, 'another writer');
  await assert.rejects(installEdition(destination, after, '--write'), /EEXIST/);
  assert.equal(await readFile(stage, 'utf8'), 'another writer');
  assert.equal(await readFile(destination, 'utf8'), serialize(before));
  await unlink(stage);
  await installEdition(destination, after, '--write');
  await assert.rejects(installEdition(destination, before, '--write'), /non-cumulative/);
  assert.equal((await installEdition(destination, after, '--write')).replay, true);
  await installEdition(destination, after, '--check');
  assert.equal(await readFile(destination, 'utf8'), serialize(after));
});

test('opening-only lots require explicit zero bids and no reported bid amount', () => {
  const opening = { current_or_final_bid: '', bid_count: '0' };
  const copy = parse([row(1), row(2, opening), row(3, { ...opening, bid_count: '' }),
    row(4, { ...opening, starting_bid: '-1' }), row(5, { ...opening, current_or_final_bid: '0' }),
    row(6, { ...opening, bid_count: '1' }), row(7, { ...opening, starting_bid: '1.2.3' })]);
  assert.equal(copy.lots.length, 1);
  assert.deepEqual(copy.openings, [{
    id: 'gsa-test-2', title: 'Laptop', page: '2', group: 'Laptops', state: 'MO', city: 'Town',
    condition: 'As-is', ended: '2026-07-31', openingUsd: 77, bids: 0,
  }]);
  assert.equal(copy.excluded.noBid, 5);
  assert.throws(() => parse([row(1), row(2, { ...opening, source_url: url + '1' })]), /Duplicate listing/);
  const revised = parse([row(1), row(2)]);
  assert.equal(compareEditions(copy, revised).changed, 1);
  assert.equal(compareEditions(copy, { ...copy, openings: [{ ...copy.openings[0], openingUsd: 70 }] }).changed, 1);
  assert.throws(() => compareEditions(copy, { ...copy, openings: copy.lots }), /Mixed price/);
});

test('title evidence avoids unrelated devices and arbitrary location and condition text', () => {
  const copy = parse([
    row(1, { title: 'Dell PowerEdge R610 Rack Server', city: 'private@invalid', condition: 'seller 42' }),
    row(2, { title: 'HP Z230 Tower Workstations' }), row(3, { title: 'Cisco Access Points' }),
    row(4, { title: 'Dell NX3200 NAS 5EA' }), row(5, { title: 'Truck RAM 1500' }),
    row(6, { title: 'LCD Hospital monitor' }), row(7, { title: 'Keyboard cases' }),
    row(8, { title: 'Cisco Access Points', category: 'appliances' }),
  ]);
  assert.deepEqual(copy.lots.map(l => l.group), ['Servers', 'Workstations', 'Networking', 'Storage systems']);
  assert.equal(copy.lots[0].city, undefined);
  assert.equal(copy.lots[0].condition, undefined);
});

// Six retired rows from the PC-30 derivative, GovAuctions CC BY 4.0.
// See docs/PUBLIC_AUCTIONS.md for attribution and selection changes.
test('the January edition reconciles every earlier bid, including reviewed exclusions', () => {
  const added = new Set([
    '385836', '385899', '385923', '386339', '385874', '386044', '385158', '383860', '383870', '384158',
    '382722', '383031', '382456', '382394', '381736', '381277', '381637', '380692', '379264', '379635',
    '379897', '379872', '379873', '377701', '378971', '378520', '378335', '378033', '377340', '377341',
    '377342', '377052', '377306', '377315', '375909', '375991', '374221', '372602', '374045', '374069',
    '373479', '373480', '372166', '369521', '367151', '366557', '365927', '365056', '363177', '363178',
    '362428',
  ]);
  const retired = [
    {"id":"gsa-3-1-QSC-I-27-110-015","page":"385167","title":"(12) Cubicle Desktops","group":"Desktops","state":"UT","ended":"2026-12-14","usd":10,"bids":1},
    {"id":"gsa-3-1-QSC-I-27-092-031","page":"384937","title":"Desktop Monitor Riser for Dual Monitors","group":"Monitors","state":"SD","ended":"2026-12-09","usd":10,"bids":1},
    {"id":"gsa-3-1-QSC-I-27-061-014","page":"384864","title":"Server Cabinets","group":"Servers","state":"TX","ended":"2026-12-07","usd":100,"bids":1},
    {"id":"gsa-3-1-QSC-I-27-061-015","page":"384865","title":"Server Cabinets","group":"Servers","state":"TX","ended":"2026-12-07","usd":113,"bids":2},
    {"id":"gsa-3-1-QSC-I-27-061-016","page":"384866","title":"Server Cabinets","group":"Servers","state":"TX","ended":"2026-12-07","usd":100,"bids":1},
    {"id":"gsa-3-1-QSC-I-27-089-025","page":"383960","title":"42 Philips Flexible Module Server FMX-4","group":"Servers","state":"MO","ended":"2026-11-30","usd":278,"bids":4},
  ];
  const prior = archive.lots.filter(l => !added.has(l.page)).map(({ id, page, title, group, state, ended, usd, bids }) =>
    ({ id, page, title, group, state, ended, usd, bids }));
  assert.equal(prior.length, 962);
  assert.ok(retired.every(r => !archive.lots.some(l => l.id === r.id || l.page === r.page)));
  assert.deepEqual(parse([row(1), ...retired.map((r, i) => row(i + 2, { title: r.title }))]).lots.map(l => l.page), ['1']);
  prior.push(...retired);
  prior.sort((a, b) => a.ended === b.ended ? Number(a.page) - Number(b.page) : a.ended < b.ended ? 1 : -1);
  assert.equal(prior.length, 968);
  assert.equal(createHash('sha256').update(JSON.stringify(prior)).digest('hex'),
    '3c7c42a251cda392d16e9fe88d5d2f82b264ed843a09f25538141efbf34c666f');
});

test('price evidence filters never compare opening amounts with actual bids, even on mixed input', () => {
  const only = { current_or_final_bid: '', bid_count: '0', city: 'Kansas City' };
  const a = parse([row(1), row(2, only), row(3, { ...only, starting_bid: '10' })]);
  const all = [...a.openings, ...a.lots];
  assert.deepEqual(matchingLots(all, defaultBidFilters).map(x => x.page), ['1']);
  const open = { ...defaultBidFilters, evidence: 'opening' as const, query: 'Laptop KANSAS city', order: 'ascending' as const };
  assert.deepEqual(matchingLots(all, open).map(x => x.page), ['3', '2']);
  assert.deepEqual(matchingLots(all, { ...open, maximum: '10' }).map(x => x.page), ['3']);
  assert.deepEqual(matchingLots(all, { ...open, order: 'descending' }).map(x => x.page), ['2', '3']);
});
