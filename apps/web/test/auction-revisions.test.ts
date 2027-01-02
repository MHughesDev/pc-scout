import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { serialize } from '../../../scripts/auction-archive.mjs';
import { historicalEdition, reviewEditions } from '../../../scripts/auction-revisions.mjs';
import { approveEdition, inspectEdition, installEdition, rollbackEdition, stageEdition } from '../../../scripts/install-auction-archive.mjs';

const archive = JSON.parse(readFileSync(new URL('../src/data/gsa-archive.json', import.meta.url), 'utf8'));
const editions = JSON.parse(readFileSync(new URL('../../../scripts/auction-editions.json', import.meta.url), 'utf8'));

test('seven public editions reproduce the selected GovAuctions records without multiplying January lots', () => {
  const dates = editions.map((m: {revision: string}) => historicalEdition(archive, editions, m.revision));
  assert.deepEqual(dates.map((d: typeof archive) => [d.generated,d.lots.length,d.openings.length]), [
    ['2026-08-01',355,0], ['2026-08-10',370,0], ['2026-09-01',449,0], ['2026-10-01',516,32],
    ['2026-11-01',690,124], ['2026-12-01',865,147], ['2027-01-01',1013,169],
  ]);
  assert.equal(serialize(dates.at(-1)), serialize(archive));
  assert.equal(editions.at(-1).csvSha256, '8779ad919cb50259101071920d4d13d86d8f82c2880f5640035baab84873c005');
  for (let i = 1; i < dates.length; i++) {
    const review = reviewEditions(dates[i-1], dates[i]);
    assert.equal(review.summary.canReplace, true);
    assert.deepEqual(review.blockers, []);
    assert.equal(review.summary.added, editions[i].addedPages.length);
    assert.equal(review.counts.openingToBid, 0);
    if (i === dates.length - 1) {
      assert.equal(review.counts.newBids, 148);
      assert.equal(review.counts.newOpenings, 22);
      assert.equal(review.summary.unchanged, 1012);
    }
  }
  const replay = reviewEditions(dates.at(-1), archive);
  assert.deepEqual(replay.changes, []);
  assert.equal(replay.summary.unchanged, 1182);
  assert.equal(replay.summary.replay, true);
});

test('an absent or modified pin cannot reproduce superseded auction evidence', () => {
  const tampered = structuredClone(archive);
  tampered.lots[0].usd++;
  assert.throws(() => historicalEdition(tampered, editions, archive.revision), /reviewed derivative/);
  assert.throws(() => historicalEdition(archive, editions, 'unknown'), /Unknown/);
  const changed = structuredClone(editions);
  changed[1].addedPages.push(changed[0].addedPages[0]);
  assert.throws(() => historicalEdition(archive, changed, archive.revision), /Duplicate/);
});

const csvHash = '1'.repeat(64);
function sample() {
  const common = { title: 'Laptop', group: 'Laptops', state: 'MO', ended: '2026-06-30' };
  const before = {
    attribution: archive.attribution, license: archive.license, revision: 'a'.repeat(40), generated: '2026-07-01',
    sourceRows: 2, excluded: { other: 0, noBid: 0, date: 0, invalid: 0 },
    lots: [{ ...common, id: 'gsa-one', page: '1', usd: 55, bids: 2 }],
    openings: [{ ...common, id: 'gsa-two', page: '2', openingUsd: 22, bids: 0 }],
  };
  const after = {
    ...before, revision: 'b'.repeat(40), generated: '2026-08-01',
    lots: [{ ...before.lots[0], usd: 60 }, { ...common, id: 'gsa-two', page: '2', usd: 31, bids: 1 }],
    openings: [],
  };
  return { before, after };
}

async function sandbox(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'pc-scout-gsa-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = pathToFileURL(join(dir, 'gsa-archive.json'));
  const folder = new URL('reviews/', file);
  const { before, after } = sample();
  await writeFile(file, serialize(before));
  return { file, folder, before, after };
}

test('opening to bid and a revised bid remain two lots and require explicit review', async t => {
  const { file, folder, before, after } = await sandbox(t);
  await assert.rejects(installEdition(file, after, '--write'), /non-cumulative/);
  const staged = await stageEdition(file, folder, after, csvHash);
  assert.deepEqual(staged.review.counts, { newBids: 0, newOpenings: 0, openingToBid: 1, revisedAmounts: 1,
    corrections: 1, withdrawals: 0 });
  assert.equal(staged.review.summary.added, 0);
  assert.deepEqual(staged.review.changes[1].old, before.openings[0]);
  assert.deepEqual(staged.review.changes[1].next, after.lots[1]);
  assert.deepEqual(await stageEdition(file, folder, after, csvHash), staged);
  assert.equal(await readFile(file, 'utf8'), serialize(before));
  assert.deepEqual(await inspectEdition(folder, staged.ticket), staged);
  await approveEdition(file, folder, staged.ticket);
  assert.equal(await readFile(file, 'utf8'), serialize(after));
  assert.equal((await approveEdition(file, folder, staged.ticket)).replay, true);
  assert.equal((await stageEdition(file, folder, after, csvHash)).ticket, null);
});

test('hard regressions block even a reviewed digest and leave the selected edition untouched', async t => {
  const { file, folder, before, after } = await sandbox(t);
  for (const candidate of [
    { ...after, revision: before.revision }, { ...after, generated: before.generated },
    { ...after, generated: '2026-06-01' }, { ...after, license: 'unknown' },
    { ...after, lots: [{ ...after.lots[0], usd: 50 }, after.lots[1]] },
    { ...after, lots: [{ ...after.lots[0], page: '3' }, after.lots[1]] },
    { ...after, lots: [{ ...after.lots[0], bids: 1 }, after.lots[1]] },
    { ...after, lots: [after.lots[0], { ...after.lots[1], usd: 20 }] },
    { ...after, lots: [after.lots[0]], sourceRows: 1 },
    { ...after, lots: [after.lots[0], { ...after.lots[1], id: 'gsa-replaced' }] },
  ]) {
    const staged = await stageEdition(file, folder, candidate, csvHash);
    assert.ok(staged.review.blockers.length);
    await assert.rejects(approveEdition(file, folder, staged.ticket), /Blocked/);
    assert.equal(await readFile(file, 'utf8'), serialize(before));
  }
});

test('changed candidate, concurrent replacement and invalid ticket fail closed', async t => {
  const { file, folder, before, after } = await sandbox(t);
  const { ticket } = await stageEdition(file, folder, after, csvHash);
  await assert.rejects(inspectEdition(folder, '../other'), /ticket/);
  const concurrent = serialize({ ...before, revision: 'c'.repeat(40) });
  await writeFile(file, concurrent);
  await assert.rejects(approveEdition(file, folder, ticket), /base changed/);
  assert.equal(await readFile(file, 'utf8'), concurrent);
  await writeFile(file, serialize(before));
  const record = new URL(ticket + '.json', folder);
  const changed = JSON.parse(await readFile(record, 'utf8'));
  changed.candidate.lots[0].usd++;
  await writeFile(record, JSON.stringify(changed) + '\n');
  await assert.rejects(approveEdition(file, folder, ticket), /Changed/);
  await assert.rejects(stageEdition(file, folder, after, csvHash), /Changed/);
  assert.equal(await readFile(file, 'utf8'), serialize(before));
});

test('rollback restores the exact December derivative, retains provenance and cannot skip an edition', async t => {
  const { file, folder } = await sandbox(t);
  const december = historicalEdition(archive, editions, editions.at(-2).revision);
  await writeFile(file, serialize(december));
  const staged = await stageEdition(file, folder, archive, editions.at(-1).csvSha256);
  await approveEdition(file, folder, staged.ticket);
  assert.equal(await readFile(file, 'utf8'), serialize(archive));

  const newer = { ...archive, revision: 'f'.repeat(40), generated: '2027-02-01' };
  const next = await stageEdition(file, folder, newer, csvHash);
  await approveEdition(file, folder, next.ticket);
  await assert.rejects(rollbackEdition(file, folder, staged.ticket), /base changed/);
  assert.equal(await readFile(file, 'utf8'), serialize(newer));
  await rollbackEdition(file, folder, next.ticket);

  await rollbackEdition(file, folder, staged.ticket);
  assert.equal(await readFile(file, 'utf8'), serialize(december));
  assert.equal((await rollbackEdition(file, folder, staged.ticket)).replay, true);
  assert.deepEqual(await inspectEdition(folder, staged.ticket), staged);
  await approveEdition(file, folder, staged.ticket);
  assert.equal(await readFile(file, 'utf8'), serialize(archive));
});

test('a modified rollback payload, blocked reversal or active writer cannot overwrite the selected edition', async t => {
  const { file, folder, before, after } = await sandbox(t);
  const staged = await stageEdition(file, folder, after, csvHash);
  await approveEdition(file, folder, staged.ticket);
  const blocked = await stageEdition(file, folder, before, csvHash);
  await assert.rejects(rollbackEdition(file, folder, blocked.ticket), /Invalid auction rollback/);

  const lock = new URL('gsa-archive.pending', file);
  await writeFile(lock, 'other writer');
  await assert.rejects(rollbackEdition(file, folder, staged.ticket), /EEXIST/);
  assert.equal(await readFile(lock, 'utf8'), 'other writer');
  await rm(lock);
  const record = new URL(staged.ticket + '.json', folder);
  const changed = JSON.parse(await readFile(record, 'utf8'));
  changed.previous.lots[0].bids++;
  await writeFile(record, JSON.stringify(changed) + '\n');
  await assert.rejects(rollbackEdition(file, folder, staged.ticket), /Changed/);
  assert.equal(await readFile(file, 'utf8'), serialize(after));
});
