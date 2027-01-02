import {
  CONDITIONS, CONDITION_GROUPS, FAULT_TYPES, MB_FORM_FACTORS, MEMORY_FORM_FACTORS, MEMORY_TYPES,
  OPERATING_SYSTEMS, PANEL_TYPES, PART_CATEGORIES, PC_INCLUDES, PSU_EFFICIENCY, PSU_MODULARITY,
  SORT_MODES, STORAGE_FORM_FACTORS, STORAGE_MEDIA, SYSTEM_TYPES, knownCurrency, validAttributeFilters, supportsListingFilters,
  type PartQuery, type PcQuery, type SearchQuery,
} from '@pc-scout/core';
import { defaultRegistry, retailProfiles, retiredDeals } from '@pc-scout/providers';

type Check = (value: unknown) => boolean;
const flag: Check = v => typeof v === 'boolean';
const numberIn = (min: number, max: number): Check =>
  v => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const integer = (min: number, max: number): Check => {
  const inRange = numberIn(min, max);
  return v => Number.isSafeInteger(v) && inRange(v);
};
const oneOf = (values: readonly string[]): Check => v => typeof v === 'string' && values.includes(v);
const list = (item: Check, max = 32): Check => v => Array.isArray(v) && v.length <= max
  && Array.from(v).every(item) && new Set(v).size === v.length;
const choices = (values: readonly string[]) => list(oneOf(values));
const country: Check = v => typeof v === 'string' && /^[A-Z]{2}$/.test(v);

// Reject obvious pasted links and credentials before they become durable or reach a provider.
export function safeText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0
    && !/[\p{Cc}]|:\/\/|\b(?:bearer\s+\S+|basic\s+[a-z0-9+/]{12,}={0,2})|(?:api[_-]?key|token|secret|authorization|password|cookie)\s*[:=]/iu.test(value);
}

const term: Check = v => safeText(v, 100);
const terms = list(term);
const count = integer(0, 1_000_000);
const measure = numberIn(0, 1_000_000_000);
const percent = numberIn(0, 100);
const hours = numberIn(1 / 3600, 87_600);

// Explicit source IDs are the entire execution scope. Don't accept a second, conflicting
// scope (excludeProviders, providerTiers or maxProviders) for a per-source checkpoint.
const shared = {
  mode: oneOf(['pc', 'part']), includeProviders: list(term, 20),
  q: (v: unknown) => safeText(v, 300), exactPhrase: flag, titleOnly: flag, excludeTerms: terms,
  priceMin: measure, priceMax: measure, includeShippingInPrice: flag, maxShipping: measure,
  currency: (v: unknown) => typeof v === 'string' && /^[A-Z]{3}$/.test(v) && knownCurrency(v),
  discountMinPct: percent, conditions: choices(CONDITIONS), conditionGroups: choices(Object.keys(CONDITION_GROUPS)),
  listingTypes: choices(['fixed', 'auction', 'best_offer', 'classified', 'wanted']),
  endingWithinHours: hours, listedWithinHours: hours, hasImages: flag,
  excludeBundles: flag, excludeLots: flag, excludeMining: flag,
  sellerTypes: choices(['private', 'business', 'retailer', 'refurbisher', 'marketplace', 'charity', 'government', 'unknown']),
  minSellerRating: percent, minFeedbackCount: integer(0, 1_000_000_000), topRatedOnly: flag, excludeSellers: terms,
  countries: list(country), excludeCountries: list(country), shipsTo: country, regions: list(country),
  postalCode: (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 -]{0,15}$/.test(v),
  radiusKm: numberIn(0, 40_000), localPickupOnly: flag, budgetMs: integer(1, 60_000),
  perProviderLimit: integer(1, 500), limit: integer(1, 2000), sort: oneOf(SORT_MODES),
  groupDuplicates: flag, specMode: oneOf(['strict', 'loose']),
  brands: terms, cpuBrands: terms, cpuFamilies: terms, cpuSockets: terms, coresMin: count, threadsMin: count,
  cpuGenMin: count, cpuGenMax: count, cpuTierMin: count, gpuBrands: terms, gpuSeries: terms, gpuModel: term,
  vramMinGB: measure, vramMaxGB: measure, gpuTierMin: count, psuEfficiency: choices(PSU_EFFICIENCY),
  screenSizeMin: measure, screenSizeMax: measure, refreshMin: measure, panelTypes: choices(PANEL_TYPES),
  resolutionMin: (v: unknown) => typeof v === 'string' && /^[1-9]\d{0,4} ?[x×] ?[1-9]\d{0,4}$/i.test(v),
} satisfies Partial<Record<keyof SearchQuery, Check>>;

const pc = {
  ...shared, systemTypes: choices(SYSTEM_TYPES), cpuModel: term, allowIntegrated: flag, requireDiscreteGpu: flag,
  ramMinGB: measure, ramMaxGB: measure, ramTypes: choices(MEMORY_TYPES), ramSpeedMin: count, ecc: flag,
  storageMinGB: measure, storageMaxGB: measure, requireSSD: flag, requireNVMe: flag, requireHDD: flag,
  driveCountMin: count, psuWattsMin: count, psuWattsMax: count, os: choices(OPERATING_SYSTEMS),
  touchscreen: flag, includes: choices(PC_INCLUDES.map(i => i.id)), faultTypes: choices(FAULT_TYPES.map(f => f.id)),
  untestedOk: flag, perfIndexMin: measure,
} satisfies Partial<Record<keyof PcQuery, Check>>;

const part = {
  ...shared, attributeFilters: v => Boolean(v) && typeof v === 'object' && Object.values(v as object)
    .every(value => typeof value !== 'string' || term(value)),
  category: oneOf(PART_CATEGORIES), mpn: term, tdpMax: measure, requireIgpu: flag, unlockedOnly: flag,
  gpuLengthMaxMm: measure, excludeMiningCards: flag, gpuSegment: choices(['consumer', 'workstation', 'datacenter']),
  chipsets: terms, mbFormFactors: choices(MB_FORM_FACTORS), memorySlotsMin: count, m2SlotsMin: count,
  sataPortsMin: count, requireWifi: flag, memoryTypes: choices(MEMORY_TYPES),
  memoryFormFactors: choices(MEMORY_FORM_FACTORS), memoryTotalMinGB: measure, memoryTotalMaxGB: measure,
  memorySpeedMin: count, casMax: count, moduleCount: integer(1, 256), requireEcc: flag, requireRegistered: flag,
  storageMedia: choices(STORAGE_MEDIA), storageFormFactors: choices(STORAGE_FORM_FACTORS),
  capacityMinGB: measure, capacityMaxGB: measure, nandTypes: terms, requireDram: flag, tbwMin: measure,
  readMin: measure, rpmMin: count, enterpriseOnly: flag, wattsMin: count, wattsMax: count,
  psuModularity: choices(PSU_MODULARITY), psuFormFactors: terms, requireAtx3: flag, min12vhpwr: count,
  caseTypes: terms, caseSupports: choices(MB_FORM_FACTORS), maxGpuMmMin: measure, maxCoolerMmMin: measure,
  radiatorSupport: terms, bays35Min: count, coolerTypes: terms, coolerSockets: terms, coolerHeightMaxMm: measure,
  radiatorSizeMm: list(integer(1, 2000)), fanSizeMm: list(integer(1, 2000)), noiseMaxDba: measure, rgb: flag,
  responseMaxMs: measure, curved: flag, syncTypes: terms, usbcPowerMin: measure,
  networkClass: terms, networkSpeed: terms, portsMin: count, switchTypes: terms, keyboardSizes: terms,
  wireless: flag, hotswap: flag, dpiMin: count, weightMaxG: measure,
} satisfies Partial<Record<keyof PartQuery, Check>>;

function invalid(): never {
  throw new TypeError('Invalid saved search query');
}

/** Validate both writes and restored data. Never include user input in errors. */
export function validateQuery(input: unknown, context: 'save' | 'restore' = 'save'): SearchQuery {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
  const fields = Object.fromEntries(Object.entries(input));
  const checks: Record<string, Check> = fields.mode === 'pc' ? pc : part;
  if (!Object.hasOwn(fields, 'mode') || !Object.hasOwn(fields, 'includeProviders')) invalid();
  for (const [key, value] of Object.entries(fields)) {
    if (!Object.hasOwn(checks, key) || !checks[key]!(value)) invalid();
    if (typeof value === 'number' && key.includes('Min')) {
      const upper = fields[key.replace('Min', 'Max')];
      if (typeof upper === 'number' && value > upper) invalid();
    }
  }
  const query = fields as SearchQuery;
  // Stored alert snapshots do not include all incremental destination charges.
  // Never downgrade a delivered watch to an item-price or shipping alert.
  if (query.sort === 'delivered_price_asc') invalid();
  if (query.mode === 'part' && 'attributeFilters' in query && !validAttributeFilters(query.category, query.attributeFilters)) invalid();
  if (!query.includeProviders?.length || Buffer.byteLength(JSON.stringify(query)) > 16_384) invalid();
  for (const id of query.includeProviders) {
    // Capability is stable across demo/live and missing credentials. Readiness is checked on each run.
    const d = defaultRegistry.get(id)?.definition;
    // An installed retailer can lose its grant between checkpoints or on restart.
    // Preserve the explicit list. The worker rechecks readiness before every fetch.
    const gatedRetail = context === 'restore' && retailProfiles.some(p => p.id === id);
    // Old watches may include retired endpoints alongside still-authorized providers.
    const retired = context === 'restore' && (id === 'bidprowl' || retiredDeals.some(([source]) => source === id));
    if (!d || (!retired && (!d.enabled || (!d.hasLiveFetch && !gatedRetail))) || !['free_open', 'free_key', 'free_quota'].includes(d.cost)
      || d.credentials?.free === false || !d.kinds.includes(query.mode)
      || (query.mode === 'part' && query.category && d.categories?.length && !d.categories.includes(query.category))
      // Additional capability facts must not disable every source in an older schedule.
      // The live planner still rejects incompatible providers before any request.
      || (context === 'save' && !supportsListingFilters(d, query))
      || (query.regions?.length && !d.regions.includes('*') && !d.regions.some(r => query.regions!.includes(r)))) invalid();
  }
  return structuredClone(query);
}
