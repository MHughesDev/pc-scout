import type { AttributeFilters, ConditionGroup, ListingType, MemoryFormFactor, MemoryType, PartCategory, SearchQuery, SortMode, SystemType } from '@pc-scout/core';

export const SORTS: Array<[SortMode, string]> = [
  ['relevance', 'Relevance'], ['best_value', 'Best value'], ['price_asc', 'Lowest item price'],
  ['total_price_asc', 'Lowest item + shipping'], ['delivered_price_asc','Lowest complete delivered quote'], ['price_desc', 'Highest item price'],
  ['distance', 'Nearest pickup'], ['ending_soonest', 'Ending soonest'], ['newest', 'Newest'], ['discount', 'Largest discount'],
  ['seller_rating', 'Seller rating'],
];

export interface DraftQuery {
  mode: 'pc' | 'part';
  q: string;
  category?: PartCategory;
  attributeFilters?: AttributeFilters;
  specMode?: 'strict' | 'loose';
  listingTypes: ListingType[];
  endingWithinHours?: number;
  includeShippingInPrice: boolean;
  sort: SortMode;
  shipsTo?: string;
  memoryTypes: MemoryType[];
  memoryFormFactors: MemoryFormFactor[];
  memoryTotalMinGB?: number;
  memoryTotalMaxGB?: number;
  memorySpeedMin?: number;
  moduleCount?: number;
  casMax?: number;
  priceMin?: number;
  priceMax?: number;
  conditionGroups: ConditionGroup[];
  systemTypes: SystemType[];
  cpuBrands: string[];
  gpuBrands: string[];
  vramMinGB?: number;
  ramMinGB?: number;
  gpuTierMin?: number;
  requireDiscreteGpu?: boolean;
  requireNVMe?: boolean;
  requireHDD?: boolean;
  untestedOk: boolean;
  excludeLots: boolean;
  localPickupOnly: boolean;
  pickupCountry?: string;
  postalCode?: string;
  radiusKm?: number;
}

export const DEFAULT_DRAFT: DraftQuery = {
  memoryTypes: [], memoryFormFactors: [], listingTypes: [], sort: 'relevance', includeShippingInPrice: false,
  mode: 'pc', q: '', conditionGroups: ['new', 'refurbished', 'used', 'broken'],
  systemTypes: [], cpuBrands: [], gpuBrands: [], untestedOk: true, excludeLots: true, localPickupOnly: false,
};

export function toSearchQuery(d: DraftQuery): Partial<SearchQuery> {
  const common = {
    q: d.q.trim() || undefined,
    sort: d.sort, includeShippingInPrice: d.includeShippingInPrice,
    ...(d.sort==='delivered_price_asc' && d.shipsTo ? {shipsTo:d.shipsTo} : {}),
    listingTypes: d.listingTypes.length ? d.listingTypes : undefined,
    endingWithinHours: d.listingTypes.length === 1 && d.listingTypes[0] === 'auction' ? d.endingWithinHours : undefined,
    priceMin: d.priceMin, priceMax: d.priceMax,
    conditionGroups: d.conditionGroups,
    excludeLots: d.excludeLots,
    localPickupOnly: d.localPickupOnly || undefined,
    ...(d.pickupCountry && d.postalCode?.trim() && d.radiusKm && d.radiusKm > 0 ? {
      regions: [d.pickupCountry], countries: [d.pickupCountry],
      postalCode: d.postalCode.trim(), radiusKm: d.radiusKm,
    } : {}),
    limit: 300,
    budgetMs: 20_000,
  };
  if (d.mode === 'pc') {
    return {
      ...common, mode: 'pc',
      systemTypes: d.systemTypes.length ? d.systemTypes : undefined,
      cpuBrands: d.cpuBrands.length ? d.cpuBrands : undefined,
      gpuBrands: d.gpuBrands.length ? d.gpuBrands : undefined,
      vramMinGB: d.vramMinGB, ramMinGB: d.ramMinGB, gpuTierMin: d.gpuTierMin,
      requireDiscreteGpu: d.requireDiscreteGpu, requireNVMe: d.requireNVMe, requireHDD: d.requireHDD,
      untestedOk: d.untestedOk,
    } as Partial<SearchQuery>;
  }
  const part = {
    ...common, mode: 'part' as const, category: d.category,
    ...(d.category && d.attributeFilters && Object.keys(d.attributeFilters).length && { attributeFilters: d.attributeFilters }),
    ...(d.category && d.specMode && { specMode: d.specMode }),
  };
  if (d.category === 'memory') {
    return {
      ...part,
      memoryTypes: d.memoryTypes.length ? d.memoryTypes : undefined,
      memoryFormFactors: d.memoryFormFactors.length ? d.memoryFormFactors : undefined,
      memoryTotalMinGB: d.memoryTotalMinGB, memoryTotalMaxGB: d.memoryTotalMaxGB,
      moduleCount: d.moduleCount, memorySpeedMin: d.memorySpeedMin, casMax: d.casMax,
    };
  }
  if (d.category === 'cpu') return { ...part, cpuBrands: d.cpuBrands.length ? d.cpuBrands : undefined };
  if (d.category === 'gpu') {
    return {
      ...part, gpuBrands: d.gpuBrands.length ? d.gpuBrands : undefined,
      vramMinGB: d.vramMinGB, gpuTierMin: d.gpuTierMin,
    };
  }
  return part;
}

