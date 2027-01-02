import { secondarySources } from '@pc-scout/providers';
import { prepareSecondary } from '../secondary.js';

type Row = Record<string, unknown>;
function record(input: unknown): input is Row {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}
function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new RangeError(field);
}

/** Accept only explicit, documented prices. A manifest's estimated retail value never supplies one. */
export function prepareResale(input: unknown, now = Date.now()) {
  check(record(input) && Number.isSafeInteger(now) && now >= 0, 'input');
  const { source, offers } = input;
  check(typeof source === 'string' && input.region === 'US', 'market');
  const category = secondarySources.get(source)?.category;
  check(category === 'refurbisher' || source === 'bstock' || source === 'liquidation-com', 'source');
  check(Array.isArray(offers) && offers.length >= 1 && offers.length <= 5000, 'offers');
  for (const row of offers) {
    check(record(row) && row.currency === 'USD' && (row.country === undefined || row.country === 'US'), 'currency');
    check(typeof row.url === 'string' && !/[?#]/.test(row.url), 'direct link');
    if (category === 'refurbisher') {
      check(row.format === 'fixed' && row.priceEvidence === 'fixed-ask', 'ask');
    } else {
      check(row.format === 'auction' && row.priceBasis === 'lot' && Array.isArray(row.manifest), 'lot');
      check(row.priceEvidence === 'reported-bid' && row.currentBid !== undefined &&
        typeof row.bids === 'number' && row.bids > 0 ||
        row.priceEvidence === 'opening-ask' && row.openingBid !== undefined && row.bids === 0, 'bid');
    }
  }
  const prepared = prepareSecondary(input, undefined, now);
  check(prepared.accepted === offers.length && !Object.keys(prepared.rejected).length, 'incomplete or duplicate file');
  return prepared;
}
