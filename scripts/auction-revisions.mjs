// Dated derivatives of GovAuctions' CC BY 4.0 federal publication. See docs/PUBLIC_AUCTIONS.md.
import { createHash } from 'node:crypto';
import { compareEditions, serialize } from './auction-archive.mjs';

export const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');

// Store one page key per lot across cumulative editions instead of repeating prices.
// Refuse reconstruction if any selected lot, metadata or order differs from the reviewed pin.
export function historicalEdition(baseline, editions, revision) {
  const pages = new Set();
  for (const { addedPages, csvSha256, editionSha256, ...metadata } of editions) {
    for (const page of addedPages) {
      if (pages.has(page)) throw new Error('Duplicate historical lot reference');
      pages.add(page);
    }
    if (metadata.revision !== revision) continue;
    const selected = row => pages.has(row.page);
    const edition = {
      attribution: baseline.attribution, license: baseline.license, ...metadata,
      lots: baseline.lots.filter(selected), openings: baseline.openings.filter(selected),
    };
    if (edition.lots.length + edition.openings.length !== pages.size || digest(serialize(edition)) !== editionSha256) {
      throw new Error('Historical edition differs from the reviewed derivative');
    }
    compareEditions(edition, edition);
    return edition;
  }
  throw new Error('Unknown historical revision');
}

function provenance(archive) {
  return {
    revision: archive.revision, generated: archive.generated, editionSha256: digest(serialize(archive)),
    bids: archive.lots.length, openings: archive.openings.length,
  };
}

export function reviewEditions(previous, candidate) {
  const summary = compareEditions(previous, candidate);
  const prior = new Map([...previous.lots, ...previous.openings].map(row => [row.id, row]));
  const pages = new Map([...prior.values()].map(row => [row.page, row.id]));
  const changes = [];
  const blockers = new Set();
  const counts = { newBids: 0, newOpenings: 0, openingToBid: 0, revisedAmounts: 0, corrections: 0, withdrawals: 0 };
  if (!summary.replay) {
    if (candidate.generated <= previous.generated) blockers.add('non-advancing date');
    if (candidate.revision === previous.revision) blockers.add('reused revision');
    if (candidate.sourceRows < previous.sourceRows) blockers.add('smaller source');
    if (candidate.attribution !== previous.attribution || candidate.license !== previous.license) blockers.add('changed credit');
  }
  for (const next of [...candidate.lots, ...candidate.openings]) {
    const old = prior.get(next.id);
    if (pages.has(next.page) && pages.get(next.page) !== next.id) blockers.add('reused page');
    if (!old) {
      next.bids ? counts.newBids++ : counts.newOpenings++;
      changes.push({ kind: 'added', next });
      continue;
    }
    prior.delete(next.id);
    const fields = [...new Set([...Object.keys(old), ...Object.keys(next)])].filter(k => old[k] !== next[k]);
    if (!fields.length) continue;
    if (old.page !== next.page) blockers.add('changed destination');
    if (old.bids > 0 && next.bids === 0) blockers.add('bid withdrawn');
    if (old.bids > 0 && next.bids > 0 && (next.bids < old.bids || next.usd < old.usd)) blockers.add('bid regression');
    if (!old.bids && next.bids && next.usd < old.openingUsd) blockers.add('below prior opening');
    const transition = !old.bids && next.bids > 0;
    if (transition) counts.openingToBid++;
    else {
      counts.corrections++;
      if ((old.usd ?? old.openingUsd) !== (next.usd ?? next.openingUsd)) counts.revisedAmounts++;
    }
    changes.push({ kind: transition ? 'opening-to-bid' : 'correction', fields, old, next });
  }
  for (const old of prior.values()) {
    counts.withdrawals++;
    blockers.add('missing prior lot');
    changes.push({ kind: 'missing', old });
  }
  return { previous: provenance(previous), candidate: provenance(candidate), summary, counts, blockers: [...blockers], changes };
}
