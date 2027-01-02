import type { AttributeFilters } from '../hardware/filters.js';
import type { Condition, ConditionGroup } from '../taxonomy/condition.js';
import type { ListingKind, PartCategory, SystemType } from '../taxonomy/categories.js';
import type {
  MemoryType, MemoryFormFactor, StorageMedia, StorageFormFactor,
  PsuEfficiency, MbFormFactor, PanelType, OperatingSystem,
} from '../taxonomy/hardware.js';
import type { FaultTypeId, PcIncludeId } from '../taxonomy/hardware.js';
import type { ListingType, SellerType } from './listing.js';

export const SORT_MODES = [
  'relevance', 'price_asc', 'price_desc', 'total_price_asc', 'delivered_price_asc',
  'newest', 'ending_soonest', 'best_value', 'distance', 'discount', 'seller_rating',
] as const;
export type SortMode = (typeof SORT_MODES)[number];

/** Filters that apply to every search, whatever the mode. */
export interface CommonQuery {
  q?: string;
  exactPhrase?: boolean;
  titleOnly?: boolean;
  excludeTerms?: string[];

  priceMin?: number;
  priceMax?: number;
  currency?: string;            // target currency; all prices converted to it
  includeShippingInPrice?: boolean;
  maxShipping?: number;
  discountMinPct?: number;

  conditions?: Condition[];
  conditionGroups?: ConditionGroup[];

  listingTypes?: ListingType[];
  endingWithinHours?: number;
  listedWithinHours?: number;
  hasImages?: boolean;
  excludeBundles?: boolean;
  excludeLots?: boolean;
  excludeMining?: boolean;

  sellerTypes?: SellerType[];
  minSellerRating?: number;
  minFeedbackCount?: number;
  topRatedOnly?: boolean;
  excludeSellers?: string[];

  countries?: string[];
  excludeCountries?: string[];
  shipsTo?: string;
  postalCode?: string;
  radiusKm?: number;
  localPickupOnly?: boolean;

  includeProviders?: string[];
  excludeProviders?: string[];
  providerTiers?: string[];
  regions?: string[];
  maxProviders?: number;
  budgetMs?: number;
  perProviderLimit?: number;

  sort?: SortMode;
  limit?: number;
  groupDuplicates?: boolean;
  /** strict = only provider-supplied structured specs satisfy spec filters. */
  specMode?: 'strict' | 'loose';
}

/** PC mode: fully-assembled systems only. */
export interface PcQuery extends CommonQuery {
  mode: 'pc';
  systemTypes?: SystemType[];
  brands?: string[];

  cpuBrands?: string[];
  cpuFamilies?: string[];
  cpuGenMin?: number;
  cpuGenMax?: number;
  cpuModel?: string;
  coresMin?: number;
  threadsMin?: number;
  cpuSockets?: string[];
  cpuTierMin?: number;

  gpuBrands?: string[];
  gpuSeries?: string[];
  gpuModel?: string;
  vramMinGB?: number;
  vramMaxGB?: number;
  allowIntegrated?: boolean;
  requireDiscreteGpu?: boolean;
  gpuTierMin?: number;

  ramMinGB?: number;
  ramMaxGB?: number;
  ramTypes?: MemoryType[];
  ramSpeedMin?: number;
  ecc?: boolean;

  storageMinGB?: number;
  storageMaxGB?: number;
  requireSSD?: boolean;
  requireNVMe?: boolean;
  requireHDD?: boolean;
  driveCountMin?: number;

  psuWattsMin?: number;
  psuWattsMax?: number;
  psuEfficiency?: PsuEfficiency[];

  os?: OperatingSystem[];

  screenSizeMin?: number;
  screenSizeMax?: number;
  refreshMin?: number;
  resolutionMin?: string;
  panelTypes?: PanelType[];
  touchscreen?: boolean;

  includes?: PcIncludeId[];
  faultTypes?: FaultTypeId[];
  untestedOk?: boolean;
  perfIndexMin?: number;
}

/** Parts mode: the category selects which of the specific blocks apply. */
export interface PartQuery extends CommonQuery {
  mode: 'part';
  category?: PartCategory;
  attributeFilters?: AttributeFilters;
  brands?: string[];
  mpn?: string;

  // CPU
  cpuBrands?: string[];
  cpuFamilies?: string[];
  cpuSockets?: string[];
  coresMin?: number;
  threadsMin?: number;
  cpuGenMin?: number;
  cpuGenMax?: number;
  tdpMax?: number;
  requireIgpu?: boolean;
  unlockedOnly?: boolean;
  cpuTierMin?: number;

  // GPU
  gpuBrands?: string[];
  gpuSeries?: string[];
  gpuModel?: string;
  vramMinGB?: number;
  vramMaxGB?: number;
  gpuTierMin?: number;
  gpuLengthMaxMm?: number;
  excludeMiningCards?: boolean;
  gpuSegment?: Array<'consumer' | 'workstation' | 'datacenter'>;

  // Motherboard
  chipsets?: string[];
  mbFormFactors?: MbFormFactor[];
  memorySlotsMin?: number;
  m2SlotsMin?: number;
  sataPortsMin?: number;
  requireWifi?: boolean;

  // Memory
  memoryTypes?: MemoryType[];
  memoryFormFactors?: MemoryFormFactor[];
  memoryTotalMinGB?: number;
  memoryTotalMaxGB?: number;
  memorySpeedMin?: number;
  casMax?: number;
  moduleCount?: number;
  requireEcc?: boolean;
  requireRegistered?: boolean;

  // Storage
  storageMedia?: StorageMedia[];
  storageFormFactors?: StorageFormFactor[];
  capacityMinGB?: number;
  capacityMaxGB?: number;
  nandTypes?: string[];
  requireDram?: boolean;
  tbwMin?: number;
  readMin?: number;
  rpmMin?: number;
  enterpriseOnly?: boolean;

  // PSU
  wattsMin?: number;
  wattsMax?: number;
  psuEfficiency?: PsuEfficiency[];
  psuModularity?: Array<'Full' | 'Semi' | 'Non-modular'>;
  psuFormFactors?: string[];
  requireAtx3?: boolean;
  min12vhpwr?: number;

  // Case
  caseTypes?: string[];
  caseSupports?: MbFormFactor[];
  maxGpuMmMin?: number;
  maxCoolerMmMin?: number;
  radiatorSupport?: string[];
  bays35Min?: number;

  // Cooler / fans
  coolerTypes?: string[];
  coolerSockets?: string[];
  coolerHeightMaxMm?: number;
  radiatorSizeMm?: number[];
  fanSizeMm?: number[];
  noiseMaxDba?: number;
  rgb?: boolean;

  // Monitor
  screenSizeMin?: number;
  screenSizeMax?: number;
  resolutionMin?: string;
  refreshMin?: number;
  panelTypes?: PanelType[];
  responseMaxMs?: number;
  curved?: boolean;
  syncTypes?: string[];
  usbcPowerMin?: number;

  // Networking
  networkClass?: string[];
  networkSpeed?: string[];
  portsMin?: number;

  // Peripherals
  switchTypes?: string[];
  keyboardSizes?: string[];
  wireless?: boolean;
  hotswap?: boolean;
  dpiMin?: number;
  weightMaxG?: number;
}

export type SearchQuery = PcQuery | PartQuery;

export const isPcQuery = (q: SearchQuery): q is PcQuery => q.mode === 'pc';
export const isPartQuery = (q: SearchQuery): q is PartQuery => q.mode === 'part';

export function queryKind(q: SearchQuery): ListingKind {
  return q.mode === 'pc' ? 'pc' : 'part';
}

export const DEFAULT_QUERY: PcQuery = {
  mode: 'pc',
  currency: 'USD',
  sort: 'relevance',
  limit: 500,
  groupDuplicates: true,
  specMode: 'loose',
  budgetMs: 25_000,
  perProviderLimit: 120,
  conditionGroups: ['new', 'refurbished', 'used', 'broken'],
};
