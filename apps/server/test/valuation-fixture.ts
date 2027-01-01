import { createHash } from 'node:crypto';
import { normalizeListing, type RawListing } from '@pc-scout/core';
import type { CollectionRun } from '../src/inventory/ledger.js';
import type { Quote } from '../src/valuation/inputs.js';

export const at = Date.UTC(2026, 1, 1);
export const sources = new Set(['shop']);
export function run(id: string, patch: Partial<RawListing> = {}, time = at, region = 'US'): CollectionRun {
  const listing = normalizeListing({
    externalId: id, url: 'https://shop.merchant.org/item/' + id, title: 'DDR5 2x16GB UDIMM Rev 1.0',
    availability: 'active', condition: 'new', category: 'memory', price: 125, identifiers: { upc: '036000291452' }, ...patch,
  }, { provider: { id: 'shop', tier: 'T4', name: 'Shop', region }, kind: 'part' })!;
  listing.fetchedAt = new Date(time).toISOString();
  return {
    id, startedMs: time, finishedMs: time + 2, mode: 'live', kind: 'part', outcome: 'completed',
    providers: [{ providerId: 'shop', name: 'Shop', tier: 'T4', cost: 'free_open', state: 'done',
      pages: 1, elapsedMs: 2, fetched: 1, kept: 1, rawReceived: 1, quality: {
        requests: 1, cacheHits: 0, sourceRows: 1, duplicates: 0, capped: 0, extractionRejected: 0,
        unavailable: 0, layoutErrors: 0, reasons: {},
      } }],
    batches: new Map([['shop', [listing]]]),
  };
}

export function quote(observationId: number, patch: Partial<Quote> = {}): Quote {
  return { observationId, source: 'quote.' + observationId, kind: 'ask', currency: 'USD', quantity: 1, destination: 'US-MO',
    shipping: { min: 5, max: 5 }, tax: 2, fees: 0, duty: 0, ...patch };
}

export const receipt = () => Buffer.from('Synthetic test receipt. No transaction occurred.');
export const proof = {
  kind: 'paid_receipt' as const, sha256: createHash('sha256').update(receipt()).digest('hex'), settledMs: at + 400,
  paidMinor: 9200, quantity: 1, destination: 'US-MO', shipping: { min: 5, max: 5 }, tax: 2, duty: 0, premium: 0, fees: 0,
};
