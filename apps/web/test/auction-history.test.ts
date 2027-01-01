import assert from 'node:assert/strict';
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
    state: 'MO', ended: '2026-07-31', usd: 120.5, bids: 3,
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
  assert.equal(lots.length + omitted, archive.sourceRows);
  assert.ok(lots.length > 0 && sourceUrl(archive.revision));
  assert.equal(new Set(lots.map(l => l.id)).size, lots.length);
  assert.equal(new Set(lots.map(l => l.page)).size, lots.length);
  assert.match(snapshot.attribution, /GovAuctions/);
  assert.equal(snapshot.license, 'https://creativecommons.org/licenses/by/4.0/');
  let previous = archive.generated;
  for (const lot of lots) {
    assert.ok(lot.ended < archive.generated && lot.ended <= previous);
    previous = lot.ended;
    assert.ok(lotUrl(lot.page) && lot.usd > 0 && lot.bids > 0);
    assert.deepEqual(Object.keys(lot).sort(), ['bids', 'ended', 'group', 'id', 'page', 'state', 'title', 'usd']);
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
