import { openSync, constants, closeSync, fstatSync, readSync } from 'node:fs';
import { validEndDay } from '@pc-scout/core';
import { prepareSecondary } from '../secondary.js';

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new RangeError(field);
}

type Input = Record<string, unknown>;
function record(input: unknown): input is Input {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}

/** Local licensed snapshot only. Reject directories, symlinks and growing/truncated inputs. */
export function readMunicipal(path: string, now = Date.now()) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const start = fstatSync(fd);
    check(start.isFile() && start.size > 0 && start.size <= 5 * 1024 * 1024, 'file');
    const bytes = Buffer.alloc(start.size);
    let pos = 0;
    while (pos < bytes.length) {
      const count = readSync(fd, bytes, pos, bytes.length - pos, null);
      check(count, 'incomplete');
      pos += count;
    }
    const end = fstatSync(fd);
    check(start.size === end.size && start.ctimeMs === end.ctimeMs && start.mtimeMs === end.mtimeMs, 'changed');
    return prepareMunicipal(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)), now);
  } finally { closeSync(fd); }
}

export function prepareMunicipal(input: unknown, now = Date.now()) {
  check(record(input) && Number.isSafeInteger(now) && now >= 0, 'input');
  const { source, offers, region } = input;
  check(source === 'govdeals' || source === 'publicsurplus' || source === 'municibid', 'venue');
  check(Array.isArray(offers) && offers.length > 0 && offers.length <= 5000, 'offers');
  for (const row of offers) {
    check(record(row) && row.format === 'auction' && row.priceBasis === 'lot' && row.sellerType === 'government', 'scope');
    check(row.country === region && row.currency === (region === 'US' ? 'USD' : 'CAD'), 'market');
    check(typeof row.url === 'string', 'link');
    const link = new URL(row.url);
    check(!link.hash && (!link.search || (source === 'publicsurplus' && /^\?auc=\d{1,24}$/.test(link.search))), 'link');
  }
  const result = prepareSecondary(input, undefined, now);
  check(result.accepted === offers.length && !Object.keys(result.rejected).length, 'incomplete or duplicate batch');
  const listings = result.run.batches.get(result.id)!;
  const evidence = listings.map((listing, index) => {
    const row = offers[index] as Input;
    check(row.id === listing.externalId, 'identity');
    check(typeof row.subdivision === 'string' && /^[A-Z]{2}$/.test(row.subdivision), 'jurisdiction');
    check(row.endsOn === undefined || (validEndDay(row.endsOn) && row.endsAt === undefined), 'deadline');
    if (row.endsOn !== undefined) listing.endsOn = row.endsOn;
    check(row.assetRef === undefined || (typeof row.assetRef === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(row.assetRef)), 'asset');
    const reserve = cents(row.reserveCents);
    const removal = cents(row.removalCents);
    check(removal === undefined || !!listing.pickupTerms, 'removal terms');
    const current = listing.auction?.currentBid?.amount;
    if (reserve !== undefined && current !== undefined && row.reserveMet !== undefined)
      check(row.reserveMet === (Math.round(current * 100) >= reserve), 'reserve conflict');
    check(row.availability !== 'removed' || row.stock === undefined || row.stock === 0, 'withdrawal');
    return {
      venue: source, jurisdiction: region + '-' + row.subdivision, supplier: input.supplier as string,
      lot: listing.externalId, assetRef: row.assetRef, currency: listing.price.currency,
      deadline: listing.endsAt ?? listing.endsOn, precision: listing.endsAt ? 'instant' : listing.endsOn ? 'day' : 'unknown',
      reserveCents: reserve, reserveMet: listing.auction?.reserveMet,
      removalCents: removal, pickup: row.pickup, pickupTerms: listing.pickupTerms,
      knownPremium: row.premium !== undefined || row.premiumPercent !== undefined,
      withdrawn: listing.availability === 'removed', bid: current, opening: listing.auction?.openingBid?.amount,
    };
  });
  return { ...result, source, evidence };
}

function cents(value: unknown) {
  if (value === undefined) return;
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0, 'cents');
  return value;
}

type Edition = ReturnType<typeof prepareMunicipal>;
type Lot = Edition['evidence'][number];

/** A repeated public asset reference is a review signal, never an identity merge. */
export function reviewMunicipal(files: Edition[]) {
  check(files.length > 0 && files.length <= 50, 'editions');
  const latest = new Map<string, Lot>();
  const assets = new Map<string, Set<string>>();
  const editions = new Map<string, string>();
  const byVenue = new Map<string, { first: number; last: number; datedLots: number; replays: number;
    lots: number; openings: number; bids: number; withdrawn: number; premiums: number;
    missingClose: number; extensions: number; possibleRelists: number }>();
  for (const file of [...files].sort((a,b) => a.run.startedMs - b.run.startedMs)) {
    const at = file.run.startedMs;
    const stats = byVenue.get(file.source) ?? { first:at, last:at, datedLots:0, replays:0, lots:0, openings:0,
      bids:0, withdrawn:0, premiums:0, missingClose:0, extensions:0, possibleRelists:0 };
    byVenue.set(file.source, stats);
    const prior = editions.get(file.run.id);
    const signature = JSON.stringify([file.evidence, file.run.batches.get(file.id)]);
    if (prior !== undefined) {
      check(prior === signature, 'conflicting edition');
      stats.replays += file.evidence.length;
      continue;
    }
    editions.set(file.run.id, signature);
    stats.last = at;
    for (const item of file.evidence) {
      stats.datedLots++;
      const key = JSON.stringify([file.id, item.lot]);
      const previous = latest.get(key);
      if (previous) {
        check(item.jurisdiction === previous.jurisdiction &&
          (!item.assetRef || !previous.assetRef || item.assetRef === previous.assetRef), 'reused lot');
        if (previous.precision === item.precision && item.deadline && previous.deadline &&
          Date.parse(item.deadline) > Date.parse(previous.deadline)) stats.extensions++;
      }
      latest.set(key,item);
      if (!item.assetRef) continue;
      const alias = JSON.stringify([item.jurisdiction,item.supplier,item.assetRef]);
      const group = assets.get(alias) ?? new Set<string>();
      group.add(key);
      assets.set(alias, group);
    }
  }
  const flagged = new Set<string>();
  let suspectedGroups = 0;
  for (const group of assets.values()) if (group.size > 1) {
    suspectedGroups++;
    for (const key of group) flagged.add(key);
  }
  for (const [key, item] of latest) {
    const stats = byVenue.get(item.venue)!;
    stats.lots++;
    if (item.withdrawn) stats.withdrawn++;
    else if (item.bid !== undefined) stats.bids++;
    else stats.openings++;
    if (item.knownPremium) stats.premiums++;
    if (!item.deadline) stats.missingClose++;
    if (flagged.has(key)) stats.possibleRelists++;
  }
  return { uniqueVenueLots: latest.size, suspectedGroups, byVenue:Object.fromEntries(byVenue) };
}
