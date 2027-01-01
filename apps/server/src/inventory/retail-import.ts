import { normalizeListing, type Listing } from '@pc-scout/core';
import { retailProfile, retailSnapshot, startProviderQuality } from '@pc-scout/providers';
// Use the same classifier as PC-16's preview. It isn't in the package barrel.
import { retailKind } from '../../../../packages/providers/src/catalog/retail.js';
import type { CollectionRun } from './ledger.js';
import { observation } from './observation.js';

export class RetailImportError extends Error {}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new RetailImportError(reason);
}

function instant(value: unknown) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value), 'timestamp');
  const ms = Date.parse(value);
  check(Number.isSafeInteger(ms) && ms >= 0 &&
    new Date(ms).toISOString() === value.replace(/(:\d\d)Z$/, '$1.000Z'), 'timestamp');
  return ms;
}

const fields = new Set(['source', 'supplier', 'host', 'region', 'currency', 'kind', 'observed-at', 'rights', 'until']);

export function retailArguments(args: string[]) {
  const [file, ...rest] = args;
  check(file && !file.startsWith('-') && !/^(?:[a-z][\w+.-]*:\/\/|[\\/]{2})/i.test(file), 'local_file');
  const apply = rest.at(-1) === '--apply';
  if (apply) rest.pop();
  const scope: Record<string, string> = Object.create(null);
  for (const arg of rest) {
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    check(match && fields.has(match[1]!) && !Object.hasOwn(scope, match[1]!), 'arguments');
    scope[match[1]!] = match[2]!;
  }
  return { file, apply, scope };
}

/** Exactly one authorized, complete snapshot per source, supplier, kind and UTC instant. */
export function prepareRetailImport(scope: Record<string, string>, text: string, now = Date.now()) {
  check(Object.keys(scope).every(key => fields.has(key)), 'scope');
  const { source, supplier, host, region, currency, kind, rights } = scope;
  check(rights === 'collection-comparison-and-history', 'permission');
  check(scope.until === undefined || instant(scope.until) > now, 'expired');
  const time = instant(scope['observed-at']);
  check(time <= now, 'future');
  check(source && supplier && /^[a-z0-9_]{1,36}$/.test(supplier), 'source');
  const profile = retailProfile(source);
  check(profile.routes.includes('merchant'), 'route');
  check(host && region === profile.region && currency === profile.currency, 'scope');
  check(kind === 'part' || kind === 'pc', 'kind');

  // No search filter or preview cap. A duplicate or dropped row would make
  // this snapshot ambiguous, even if every remaining row was individually valid.
  const quality = startProviderQuality();
  const raw = quality.run(() => retailSnapshot(source, text, undefined, time));
  const counts = quality.snapshot();
  check(!counts.duplicates, 'duplicate');
  check(!counts.extractionRejected && !counts.capped && !counts.layoutErrors, 'rejected_rows');
  check(raw.length > 0, 'empty');

  const id = 'import-retail-' + source + '-' + supplier;
  const provider = { id, name: profile.name + ' (licensed file)', tier: 'T0', region };
  const seen = new Set<string>();
  const rows: Listing[] = [];
  for (const row of raw) {
    check(new URL(row.url).hostname === host && row.currency === currency, 'scope');
    check(retailKind(row) === kind, 'mixed_kind');
    check(!seen.has(row.externalId), 'duplicate');
    seen.add(row.externalId);
    check(row.title.length <= 500 && !/[<>@]|https?:|[\x00-\x1f]/i.test(row.title), 'title');
    const external = profile.marketplace ? decodeURIComponent(row.externalId) : row.externalId;
    check([external, ...Object.values(row.identifiers ?? {})].every(value =>
      value === undefined || (value.length <= 256 && !/[<>@]|https?:|[\x00-\x1f]/i.test(value))), 'identifier');
    const listing = normalizeListing(row, { provider, kind });
    check(listing && listing.price.currency === currency, 'normalization');
    listing.fetchedAt = new Date(time).toISOString();
    check(observation(listing), 'observation');
    rows.push(listing);
  }
  const run: CollectionRun = {
    id: ['import', id, kind, time].join(':'), mode: 'import', kind, outcome: 'completed',
    startedMs: time, finishedMs: time, batches: new Map([[id, rows]]),
    providers: [{ providerId: id, name: provider.name, tier: 'T0', cost: 'restricted', state: 'done',
      pages: 0, elapsedMs: 0, fetched: rows.length, kept: rows.length }],
  };
  return { id, run, rows };
}
