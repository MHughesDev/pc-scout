import type { ProviderDefinition, SearchQuery } from '../types/index.js';

export function targetedKeyword(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 100) return false;
  const keyword = value.trim();
  return /^[\p{L}\p{N}][\p{L}\p{N} ._+×()/-]+$/u.test(keyword)
    && /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(keyword)
    && !/\b(?:bearer|basic|password|secret|token|authorization)\s|www\.|\/\//i.test(keyword);
}

/** Skip impossible queries before they can consume a slot or a request.
 * Missing capability declarations remain unconstrained for legacy adapters. */
export function supportsListingFilters(
  source: Pick<ProviderDefinition, 'listingTypes' | 'unsupportedFilters' | 'requiresKeyword'>,
  query: Pick<SearchQuery, 'q' | 'listingTypes' | 'endingWithinHours' | 'excludeLots' | 'radiusKm' | 'hasImages' | 'localPickupOnly' | 'listedWithinHours'>,
) {
  if (source.requiresKeyword && !targetedKeyword(query.q)) return false;
  const { listingTypes, unsupportedFilters } = source;
  if (query.listingTypes?.length && listingTypes?.length &&
      !listingTypes.some(t => query.listingTypes!.includes(t))) return false;
  if (query.endingWithinHours !== undefined && listingTypes?.length && !listingTypes.includes('auction')) return false;
  return !unsupportedFilters?.some(key => query[key] !== undefined && query[key] !== false);
}
