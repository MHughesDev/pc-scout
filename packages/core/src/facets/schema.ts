import { hardwareFields } from '../hardware/attributes.js';
import { PART_CATEGORIES, type PartCategory } from '../taxonomy/categories.js';
import { CONDITION_GROUPS, CONDITION_LABELS } from '../taxonomy/condition.js';
import { SYSTEM_TYPE_LABELS, PART_CATEGORY_GROUPS, PART_CATEGORY_LABELS } from '../taxonomy/categories.js';
import { CPU_FAMILIES, SOCKETS } from '../taxonomy/cpu.js';
import { GPU_SERIES } from '../taxonomy/gpu.js';
import {
  MEMORY_TYPES, STORAGE_MEDIA, PSU_EFFICIENCY, MB_FORM_FACTORS, PANEL_TYPES,
  OPERATING_SYSTEMS, FAULT_TYPES, PC_INCLUDES, CHIPSETS, KEY_SWITCHES, KEYBOARD_SIZES,
} from '../taxonomy/hardware.js';

export type FieldType = 'text' | 'range' | 'select' | 'multiselect' | 'toggle' | 'chips';

export interface FacetOption { value: string; label: string }

export interface FacetField {
  key: string;
  /** Dotted keys in this group live under PartQuery.attributeFilters. */
  attributeKind?: 'number' | 'boolean' | 'text';
  label: string;
  type: FieldType;
  options?: FacetOption[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
  /** Groups fields into collapsible sections in the left panel. */
  group: string;
  /** Only shown in parts mode when the active category is one of these. */
  showForCategories?: string[];
}

const opts = (arr: readonly string[]): FacetOption[] => arr.map((v) => ({ value: v, label: v }));
const labeled = (rec: Record<string, string>): FacetOption[] => Object.entries(rec).map(([value, label]) => ({ value, label }));

/** Fields shown regardless of PC/Parts mode. */
export const COMMON_FACETS: FacetField[] = [
  { key: 'q', label: 'Search', type: 'text', group: 'query', placeholder: 'e.g. RTX 4070 gaming PC' },
  { key: 'priceRange', label: 'Price', type: 'range', min: 0, max: 5000, step: 10, unit: '$', group: 'price' },
  { key: 'maxShipping', label: 'Max shipping', type: 'range', min: 0, max: 200, step: 5, unit: '$', group: 'price' },
  { key: 'discountMinPct', label: 'Min discount %', type: 'range', min: 0, max: 90, step: 5, unit: '%', group: 'price' },

  { key: 'conditionGroups', label: 'Condition', type: 'multiselect', group: 'condition', options: Object.keys(CONDITION_GROUPS).map((g) => ({ value: g, label: g[0]!.toUpperCase() + g.slice(1) })) },
  { key: 'conditions', label: 'Condition (detailed)', type: 'multiselect', group: 'condition', options: labeled(CONDITION_LABELS) },

  { key: 'listingTypes', label: 'Listing type', type: 'multiselect', group: 'listing', options: [
    { value: 'fixed', label: 'Buy it now' }, { value: 'auction', label: 'Auction' },
    { value: 'best_offer', label: 'Best offer' }, { value: 'classified', label: 'Classified' },
  ] },
  { key: 'endingWithinHours', label: 'Ending within', type: 'select', group: 'listing', options: [
    { value: '1', label: '1 hour' }, { value: '6', label: '6 hours' }, { value: '24', label: '24 hours' }, { value: '72', label: '3 days' },
  ] },
  { key: 'listedWithinHours', label: 'Listed within', type: 'select', group: 'listing', options: [
    { value: '24', label: 'Last 24h' }, { value: '168', label: 'Last week' }, { value: '720', label: 'Last month' },
  ] },
  { key: 'hasImages', label: 'Has images', type: 'toggle', group: 'listing' },
  { key: 'excludeBundles', label: 'Exclude bundles', type: 'toggle', group: 'listing' },
  { key: 'excludeLots', label: 'Exclude bulk lots', type: 'toggle', group: 'listing' },

  { key: 'sellerTypes', label: 'Seller type', type: 'multiselect', group: 'seller', options: [
    { value: 'private', label: 'Private' }, { value: 'business', label: 'Business' },
    { value: 'retailer', label: 'Retailer' }, { value: 'refurbisher', label: 'Refurbisher' },
    { value: 'marketplace', label: 'Marketplace' }, { value: 'charity', label: 'Charity' },
  ] },
  { key: 'minSellerRating', label: 'Min seller rating', type: 'range', min: 0, max: 100, step: 5, unit: '%', group: 'seller' },
  { key: 'topRatedOnly', label: 'Top-rated sellers only', type: 'toggle', group: 'seller' },

  { key: 'countries', label: 'Country', type: 'multiselect', group: 'location', options: [] },
  { key: 'localPickupOnly', label: 'Local pickup only', type: 'toggle', group: 'location' },
  { key: 'postalCode', label: 'Near postal code', type: 'text', group: 'location' },
  { key: 'radiusKm', label: 'Radius (km)', type: 'range', min: 5, max: 500, step: 5, group: 'location' },

  { key: 'providerTiers', label: 'Source quality', type: 'multiselect', group: 'providers', options: [
    { value: 'T0', label: 'Bulk feed' }, { value: 'T1', label: 'Official API' }, { value: 'T2', label: 'Backend JSON' },
    { value: 'T4', label: 'Storefront' }, { value: 'T5', label: 'RSS feed' }, { value: 'T6', label: 'Structured page' }, { value: 'T7', label: 'Scraped' },
  ] },
  { key: 'excludeProviders', label: 'Exclude sources', type: 'chips', group: 'providers' },
];

/** PC-mode-only fields, grouped to match the left panel sections. */
export const PC_FACETS: FacetField[] = [
  { key: 'systemTypes', label: 'System type', type: 'multiselect', group: 'system', options: labeled(SYSTEM_TYPE_LABELS) },
  { key: 'brands', label: 'Brand', type: 'multiselect', group: 'system', options: [] },
  { key: 'os', label: 'Operating system', type: 'multiselect', group: 'system', options: opts(OPERATING_SYSTEMS) },

  { key: 'cpuBrands', label: 'CPU brand', type: 'multiselect', group: 'cpu', options: [{ value: 'Intel', label: 'Intel' }, { value: 'AMD', label: 'AMD' }, { value: 'Apple', label: 'Apple' }] },
  { key: 'cpuFamilies', label: 'CPU family', type: 'multiselect', group: 'cpu', options: opts(CPU_FAMILIES) },
  { key: 'coresMin', label: 'Min cores', type: 'range', min: 2, max: 64, step: 1, group: 'cpu' },
  { key: 'cpuSockets', label: 'Socket', type: 'multiselect', group: 'cpu', options: opts(SOCKETS) },
  { key: 'cpuTierMin', label: 'Min CPU tier', type: 'range', min: 0, max: 100, step: 5, group: 'cpu' },

  { key: 'gpuBrands', label: 'GPU brand', type: 'multiselect', group: 'gpu', options: [{ value: 'NVIDIA', label: 'NVIDIA' }, { value: 'AMD', label: 'AMD' }, { value: 'Intel', label: 'Intel' }] },
  { key: 'gpuSeries', label: 'GPU series', type: 'multiselect', group: 'gpu', options: opts(GPU_SERIES) },
  { key: 'vramMinGB', label: 'Min VRAM (GB)', type: 'range', min: 0, max: 48, step: 1, group: 'gpu' },
  { key: 'gpuTierMin', label: 'Min GPU tier (e.g. "3060+")', type: 'range', min: 0, max: 100, step: 5, group: 'gpu' },
  { key: 'allowIntegrated', label: 'Allow integrated graphics', type: 'toggle', group: 'gpu' },

  { key: 'ramMinGB', label: 'Min RAM (GB)', type: 'range', min: 4, max: 256, step: 4, group: 'memory' },
  { key: 'ramTypes', label: 'RAM type', type: 'multiselect', group: 'memory', options: opts(MEMORY_TYPES) },
  { key: 'ecc', label: 'ECC memory', type: 'toggle', group: 'memory' },

  { key: 'storageMinGB', label: 'Min storage (GB)', type: 'range', min: 0, max: 8000, step: 128, group: 'storage' },
  { key: 'requireSSD', label: 'Requires SSD', type: 'toggle', group: 'storage' },
  { key: 'requireNVMe', label: 'Requires NVMe', type: 'toggle', group: 'storage' },

  { key: 'psuWattsMin', label: 'Min PSU wattage', type: 'range', min: 200, max: 1600, step: 50, group: 'power' },
  { key: 'psuEfficiency', label: 'PSU efficiency', type: 'multiselect', group: 'power', options: opts(PSU_EFFICIENCY) },

  { key: 'screenSizeMin', label: 'Min screen size (in)', type: 'range', min: 10, max: 43, step: 1, group: 'display' },
  { key: 'refreshMin', label: 'Min refresh rate (Hz)', type: 'range', min: 60, max: 360, step: 10, group: 'display' },
  { key: 'panelTypes', label: 'Panel type', type: 'multiselect', group: 'display', options: opts(PANEL_TYPES) },

  { key: 'includes', label: 'Includes', type: 'multiselect', group: 'includes', options: PC_INCLUDES.map((i) => ({ value: i.id, label: i.label })) },

  { key: 'faultTypes', label: 'Fault type', type: 'multiselect', group: 'faults', options: FAULT_TYPES.map((f) => ({ value: f.id, label: f.label })) },
  { key: 'untestedOk', label: 'Include untested', type: 'toggle', group: 'faults' },
];

/** Category-specific field sets for Parts mode, keyed by PartCategory. */
export const PART_FACETS_BY_CATEGORY: Record<string, FacetField[]> = {
  cpu: [
    { key: 'cpuBrands', label: 'Brand', type: 'multiselect', group: 'spec', options: [{ value: 'Intel', label: 'Intel' }, { value: 'AMD', label: 'AMD' }] },
    { key: 'cpuFamilies', label: 'Family', type: 'multiselect', group: 'spec', options: opts(CPU_FAMILIES) },
    { key: 'cpuSockets', label: 'Socket', type: 'multiselect', group: 'spec', options: opts(SOCKETS) },
    { key: 'coresMin', label: 'Min cores', type: 'range', min: 2, max: 64, group: 'spec' },
    { key: 'threadsMin', label: 'Min threads', type: 'range', min: 2, max: 256, group: 'spec' },
    { key: 'tdpMax', label: 'Max TDP (W)', type: 'range', min: 15, max: 350, group: 'spec' },
    { key: 'requireIgpu', label: 'Has integrated graphics', type: 'toggle', group: 'spec' },
    { key: 'unlockedOnly', label: 'Unlocked (overclockable)', type: 'toggle', group: 'spec' },
  ],
  gpu: [
    { key: 'gpuBrands', label: 'Brand', type: 'multiselect', group: 'spec', options: [{ value: 'NVIDIA', label: 'NVIDIA' }, { value: 'AMD', label: 'AMD' }, { value: 'Intel', label: 'Intel' }] },
    { key: 'gpuSeries', label: 'Series', type: 'multiselect', group: 'spec', options: opts(GPU_SERIES) },
    { key: 'vramMinGB', label: 'Min VRAM (GB)', type: 'range', min: 2, max: 48, group: 'spec' },
    { key: 'gpuTierMin', label: 'Min performance tier', type: 'range', min: 0, max: 100, group: 'spec' },
    { key: 'gpuLengthMaxMm', label: 'Max length (mm)', type: 'range', min: 150, max: 400, group: 'spec' },
    { key: 'gpuSegment', label: 'Segment', type: 'multiselect', group: 'spec', options: [{ value: 'consumer', label: 'Consumer' }, { value: 'workstation', label: 'Workstation' }, { value: 'datacenter', label: 'Datacenter' }] },
    { key: 'excludeMiningCards', label: 'Exclude ex-mining cards', type: 'toggle', group: 'spec' },
  ],
  motherboard: [
    { key: 'chipsets', label: 'Chipset', type: 'multiselect', group: 'spec', options: opts(Object.keys(CHIPSETS)) },
    { key: 'cpuSockets', label: 'Socket', type: 'multiselect', group: 'spec', options: opts(SOCKETS) },
    { key: 'mbFormFactors', label: 'Form factor', type: 'multiselect', group: 'spec', options: opts(MB_FORM_FACTORS) },
    { key: 'memorySlotsMin', label: 'Min memory slots', type: 'range', min: 1, max: 8, group: 'spec' },
    { key: 'm2SlotsMin', label: 'Min M.2 slots', type: 'range', min: 0, max: 6, group: 'spec' },
    { key: 'requireWifi', label: 'Onboard Wi-Fi', type: 'toggle', group: 'spec' },
  ],
  memory: [
    { key: 'memoryTypes', label: 'Type', type: 'multiselect', group: 'spec', options: opts(MEMORY_TYPES) },
    { key: 'memoryTotalMinGB', label: 'Min total (GB)', type: 'range', min: 4, max: 256, group: 'spec' },
    { key: 'memorySpeedMin', label: 'Min speed (MT/s)', type: 'range', min: 1600, max: 8000, group: 'spec' },
    { key: 'casMax', label: 'Max CAS latency', type: 'range', min: 10, max: 40, group: 'spec' },
    { key: 'requireEcc', label: 'ECC', type: 'toggle', group: 'spec' },
  ],
  storage: [
    { key: 'storageMedia', label: 'Media', type: 'multiselect', group: 'spec', options: opts(STORAGE_MEDIA) },
    { key: 'capacityMinGB', label: 'Min capacity (GB)', type: 'range', min: 32, max: 20000, group: 'spec' },
    { key: 'rpmMin', label: 'Min RPM (HDD)', type: 'select', group: 'spec', options: [{ value: '5400', label: '5400' }, { value: '7200', label: '7200' }, { value: '10000', label: '10000+' }] },
    { key: 'requireDram', label: 'Has DRAM cache', type: 'toggle', group: 'spec' },
    { key: 'enterpriseOnly', label: 'Enterprise/datacenter grade', type: 'toggle', group: 'spec' },
  ],
  psu: [
    { key: 'wattsMin', label: 'Min wattage', type: 'range', min: 150, max: 2000, group: 'spec' },
    { key: 'psuEfficiency', label: 'Efficiency', type: 'multiselect', group: 'spec', options: opts(PSU_EFFICIENCY) },
    { key: 'psuModularity', label: 'Modularity', type: 'multiselect', group: 'spec', options: [{ value: 'Full', label: 'Full' }, { value: 'Semi', label: 'Semi' }, { value: 'Non-modular', label: 'Non-modular' }] },
    { key: 'requireAtx3', label: 'ATX 3.x / 12V-2x6', type: 'toggle', group: 'spec' },
  ],
  case: [
    { key: 'caseTypes', label: 'Type', type: 'multiselect', group: 'spec', options: [] },
    { key: 'maxGpuMmMin', label: 'Min GPU clearance (mm)', type: 'range', min: 200, max: 500, group: 'spec' },
    { key: 'bays35Min', label: 'Min 3.5" bays', type: 'range', min: 0, max: 12, group: 'spec' },
  ],
  cpu_cooler: [
    { key: 'coolerTypes', label: 'Type', type: 'multiselect', group: 'spec', options: [{ value: 'Air', label: 'Air' }, { value: 'AIO liquid', label: 'AIO liquid' }, { value: 'Passive', label: 'Passive' }] },
    { key: 'coolerHeightMaxMm', label: 'Max height (mm)', type: 'range', min: 30, max: 200, group: 'spec' },
    { key: 'radiatorSizeMm', label: 'Radiator size', type: 'multiselect', group: 'spec', options: [{ value: '120', label: '120mm' }, { value: '240', label: '240mm' }, { value: '280', label: '280mm' }, { value: '360', label: '360mm' }] },
    { key: 'noiseMaxDba', label: 'Max noise (dBA)', type: 'range', min: 10, max: 45, group: 'spec' },
  ],
  monitor: [
    { key: 'screenSizeMin', label: 'Min size (in)', type: 'range', min: 15, max: 65, group: 'spec' },
    { key: 'refreshMin', label: 'Min refresh (Hz)', type: 'range', min: 60, max: 360, group: 'spec' },
    { key: 'panelTypes', label: 'Panel', type: 'multiselect', group: 'spec', options: opts(PANEL_TYPES) },
    { key: 'responseMaxMs', label: 'Max response (ms)', type: 'range', min: 1, max: 16, group: 'spec' },
    { key: 'curved', label: 'Curved', type: 'toggle', group: 'spec' },
  ],
  keyboard: [
    { key: 'switchTypes', label: 'Switch', type: 'multiselect', group: 'spec', options: opts(KEY_SWITCHES) },
    { key: 'keyboardSizes', label: 'Size', type: 'multiselect', group: 'spec', options: opts(KEYBOARD_SIZES) },
    { key: 'wireless', label: 'Wireless', type: 'toggle', group: 'spec' },
    { key: 'hotswap', label: 'Hot-swappable', type: 'toggle', group: 'spec' },
  ],
  mouse: [
    { key: 'wireless', label: 'Wireless', type: 'toggle', group: 'spec' },
    { key: 'dpiMin', label: 'Min DPI', type: 'range', min: 800, max: 32000, group: 'spec' },
    { key: 'weightMaxG', label: 'Max weight (g)', type: 'range', min: 40, max: 150, group: 'spec' },
  ],
};

export function hardwareFacets(category: PartCategory): FacetField[] {
  return Object.entries(hardwareFields(category)).map(([key, field]) => ({
    key, label: field.label, group: 'hardware', attributeKind: field.kind,
    type: field.kind === 'number' ? 'range' : field.kind === 'boolean' || field.options ? 'select' : 'text',
    unit: field.unit, min: field.min, max: field.max, step: field.unit === '' ? 1 : undefined,
    options: field.kind === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]
      : field.options ? opts(field.options) : undefined,
  }));
}

for (const category of PART_CATEGORIES) {
  (PART_FACETS_BY_CATEGORY[category] ??= []).push(...hardwareFacets(category));
}

export const PART_CATEGORY_OPTIONS = PART_CATEGORY_GROUPS;
export { PART_CATEGORY_LABELS };

export function facetsForQuery(mode: 'pc' | 'part', category?: string): FacetField[] {
  if (mode === 'pc') return [...COMMON_FACETS, ...PC_FACETS];
  return [...COMMON_FACETS, ...(category && Object.hasOwn(PART_FACETS_BY_CATEGORY, category) ? PART_FACETS_BY_CATEGORY[category]! : [])];
}
