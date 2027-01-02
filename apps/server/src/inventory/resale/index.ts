import { publicTerm } from '@pc-scout/core';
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
  const evidence = prepared.run.batches.get(prepared.id)!.map((listing, index) => {
    const row = offers[index] as Row;
    check(listing.externalId === row.id, 'identity');
    const details = facts(row);
    // An inferred default in the presentation model is not a supplied grade.
    if (row.condition === undefined) listing.conditionKnown = false;
    const manifest = (row.manifest as Row[] | undefined)?.map(item => {
      check(typeof item.line === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(item.line), 'manifest line');
      return { line:item.line, qty:item.qty as number, ...facts(item) };
    });
    if (manifest) check(new Set(manifest.map(line => line.line)).size === manifest.length, 'duplicate line');
    const modules = row.kitModules;
    if (modules !== undefined) check(input.kind === 'part' && input.category === 'memory' &&
      !listing.isLot && typeof modules === 'number' && Number.isInteger(modules) &&
      modules >= 2 && modules <= 32, 'kit');
    const unit = !listing.isLot && listing.listingType === 'fixed';
    const excluded = !unit || !listing.conditionKnown || listing.condition === 'for_parts' ||
      !!details.damage || details.missing === undefined || details.missing.length > 0;
    return { id:listing.externalId, unit, excluded, ...details, manifest, kitModules:modules };
  });
  return { ...prepared, evidence, metrics: {
    wholeLots:evidence.filter(item => !item.unit).length,
    fixedUnits:evidence.filter(item => item.unit).length,
    knownGrades:evidence.filter(item => item.grade !== undefined).length,
    excludedFromUnitComparison:evidence.filter(item => item.excluded).length,
  } };
}

const components = new Set(['cpu','gpu','storage','memory','battery','charger','os','psu','motherboard','cables']);
function facts(row: Row) {
  function term(value: unknown) {
    if (value === undefined) return;
    const safe = publicTerm(value);
    check(safe, 'evidence');
    return safe;
  }
  const missing = row.missingComponents;
  check(missing === undefined || Array.isArray(missing) && missing.length <= components.size &&
    new Set(missing).size === missing.length && missing.every(part => components.has(part)), 'components');
  return { grade:term(row.grade), damage:term(row.damageNotes), warranty:term(row.warrantyTerms),
    missing:missing === undefined ? undefined : [...missing] as string[] };
}
