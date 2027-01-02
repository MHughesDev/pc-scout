import type { RawListing } from '@pc-scout/core';
import { adjudicate, freeze, type Manifest, type Item, type Panel } from './holdout.js';
import { replay } from './replay.js';

function interval(n: number, d: number) {
  if (!d) return null;
  const value = n / d, z = 1.95996398454, denominator = 1 + z ** 2 / d;
  const mid = (value + z ** 2 / (2 * d)) / denominator;
  const half = z * Math.sqrt((value * (1 - value) + z ** 2 / (4 * d)) / d) / denominator;
  return { n, d, value, wilson95: [Math.max(0, mid - half), Math.min(1, mid + half)] };
}

function input(item: Item, side: string): RawListing {
  const { brand, revision, model, mpn, gtin, upc, ean } = item.evidence;
  // PC-85's ledger requires a positive amount and a URL. These inert test
  // values are never used as identity evidence or recorded outside memory.
  return { externalId: side, url: 'https://shop.merchant.org/item/' + side, title: item.title,
    condition: item.condition === 'unknown' ? undefined : item.condition, price: 1, category: item.category,
    structured: { brand, revision, model }, identifiers: { gtin, upc, ean, mpn } };
}

export function evaluateHoldout(manifest: Manifest, panel: Panel, perCell = 10) {
  const set = freeze(manifest, perCell);
  const trials = adjudicate(set, panel).map(({id, row, stratum, reviews, label, unresolved}) => {
    if (!label || row.frame === 'retrieval') return { stratum, reviews, unresolved, label, retrieved: row.retrieved,
      disposition: 'withheld' as const, disagreed: false };
    const trial = replay({ id, stratum, rule: 'private', product: label === 'same' ? 'same' : 'incompatible',
      offer: 'insufficient', left: input(row.left,'a'), right: input(row.right,'b') });
    return { stratum, reviews, unresolved, label, retrieved: row.retrieved,
      disposition: trial.orderDisagreement ? 'review' as const : trial.forward.catalog, disagreed: trial.orderDisagreement };
  });
  const summaries = Object.entries(set.counts).map(([stratum, eligible]) => {
    const sample = trials.filter(t => t.stratum === stratum);
    const resolved = sample.filter(t => t.label);
    const positive = resolved.filter(t => t.label === 'same');
    const negative = resolved.filter(t => t.label === 'different');
    const labels = {
      sampled: sample.length, adjudicated: resolved.length, positives: positive.length, negatives: negative.length,
      pending: sample.filter(t => t.unresolved === 'pending').length,
      insufficient: sample.filter(t => t.unresolved === 'insufficient').length,
      disagreements: sample.filter(t => t.unresolved === 'disagreed').length,
    };
    const agreed = labels.adjudicated + labels.insufficient;
    const agreement = interval(agreed, agreed + labels.disagreements);
    if (stratum.startsWith('retrieval|')) return { stratum, eligible, ...labels, agreement,
      missedCandidates: positive.filter(t => !t.retrieved).length };
    const linked = positive.filter(t => t.disposition === 'linked').length;
    const falseLinks = negative.filter(t => t.disposition === 'linked').length;
    const reportable = positive.length > 0 && negative.length > 0;
    return { stratum, eligible, ...labels, agreement, linked, falseLinks, missedLinks: positive.length - linked,
      abstentions: resolved.filter(t => t.disposition === 'review').length,
      orderDisagreements: resolved.filter(t => t.disagreed).length,
      precision: reportable ? interval(linked, linked + falseLinks) : null,
      recall: reportable ? interval(linked, positive.length) : null };
  });
  return { frame: set.frame, eligible: set.eligible, sampled: set.sample.length,
    adjudicated: trials.filter(t => t.label).length, strata: summaries };
}
