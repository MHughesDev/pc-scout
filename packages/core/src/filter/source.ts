import type { ProviderDefinition, SearchQuery } from '../types/index.js';

/** Skip impossible queries before they can consume a slot or a request.
 * Missing capability declarations remain unconstrained for legacy adapters. */
export function supportsListingFilters(
  source: Pick<ProviderDefinition, 'listingTypes' | 'unsupportedFilters'>,
  query: Pick<SearchQuery, 'listingTypes' | 'endingWithinHours' | 'excludeLots' | 'radiusKm' | 'hasImages' | 'listedWithinHours'>,
) {
  const { listingTypes, unsupportedFilters } = source;
  if (query.listingTypes?.length && listingTypes?.length &&
      !listingTypes.some(t => query.listingTypes!.includes(t))) return false;
  if (query.endingWithinHours !== undefined && listingTypes?.length && !listingTypes.includes('auction')) return false;
  return !unsupportedFilters?.some(key => query[key] !== undefined && query[key] !== false);
}
