import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { serialize } from '../../../scripts/auction-archive.mjs';
import { historicalEdition, reviewEditions } from '../../../scripts/auction-revisions.mjs';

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
