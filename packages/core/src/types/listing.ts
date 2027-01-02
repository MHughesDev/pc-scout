import type { HardwareAttributes } from '../hardware/attributes.js';
import type { Condition } from '../taxonomy/condition.js';
import type { ListingKind, PartCategory, SystemType } from '../taxonomy/categories.js';
import type {
  MemoryType, MemoryFormFactor, StorageMedia, StorageFormFactor,
  PsuEfficiency, MbFormFactor, PanelType, OperatingSystem,
} from '../taxonomy/hardware.js';
import type { FaultTypeId, PcIncludeId, ListingFlagId } from '../taxonomy/hardware.js';

export interface Money {
  amount: number;
  currency: string; // ISO 4217
}

export interface Image {
  url: string;
  thumb?: string;
  width?: number;
  height?: number;
}

/** Additional charges for one sale unit at a stated destination. Explicit
 * zero means included. A missing field is never an implied zero. */
export interface DeliveryCharges {
  destination: string;
  freight?: Money;
  tax?: Money;
  duty?: Money;
  fees?: Money;
  returns?: 'accepted' | 'final';
}

export interface Shipping {
  charges?: DeliveryCharges;
  free: boolean;
  cost?: Money;
  localPickupOnly?: boolean;
  etaDays?: [number, number];
  shipsTo?: string[];
  expedited?: boolean;
}

export type SellerType =
  | 'private' | 'business' | 'retailer' | 'refurbisher' | 'marketplace' | 'charity' | 'government' | 'unknown';

export interface Seller {
  name?: string;
  url?: string;
  type: SellerType;
  /** Normalized 0..1 across every provider's own scale. */
  rating?: number;
  ratingCount?: number;
  topRated?: boolean;
  memberSince?: string;
}

export interface Location {
  country?: string;   // ISO 3166-1 alpha-2
  region?: string;
  city?: string;
  postalCode?: string;
  lat?: number;
  lng?: number;
  /** Filled by the engine when the query supplied an origin. */
  distanceKm?: number;
}

export type ListingType = 'fixed' | 'auction' | 'best_offer' | 'classified' | 'wanted';

export interface AuctionInfo {
  bids?: number;
  endsAt?: string;
  reserveMet?: boolean;
  currentBid?: Money;
  openingBid?: Money;
  buyItNow?: Money;
}

/** Provenance for any parsed value. Nothing inferred is presented as fact. */
export type SpecSource = 'structured' | 'title' | 'description' | 'inferred';

export interface Parsed<T> {
  value: T;
  confidence: number; // 0..1
  source: SpecSource;
}

export interface CpuSpec {
  brand?: string;
  family?: string;
  model?: string;
  gen?: number;
  cores?: number;
  threads?: number;
  socket?: string;
  baseClockGHz?: number;
  boostClockGHz?: number;
  tdp?: number;
  igpu?: boolean;
  unlocked?: boolean;
  tier?: number;
}

export interface GpuSpec {
  brand?: string;
  model?: string;
  modelId?: string;
  series?: string;
  segment?: 'consumer' | 'workstation' | 'datacenter' | 'mobile';
  vramGB?: number;
  vramType?: string;
  aib?: string;
  integrated?: boolean;
  tier?: number;
  lengthMm?: number;
  tdp?: number;
}

export interface MemorySpec {
  totalGB?: number;
  type?: MemoryType;
  formFactor?: MemoryFormFactor;
  speedMTs?: number;
  cas?: number;
  modules?: number;
  moduleGB?: number;
  ecc?: boolean;
  registered?: boolean;
  profile?: string;
  xmp?: boolean;
  expo?: boolean;
  voltageV?: number;
  rank?: string;
  onDieEcc?: boolean;
  deviceWidth?: number;
  pins?: number;
  heightMm?: number;
}

export interface StorageSpec {
  capacityGB: number;
  media?: StorageMedia;
  solidState?: boolean;
  protocol?: string;
  m2Key?: string;
  formFactor?: StorageFormFactor;
  interface?: string;
  nand?: string;
  enterprise?: boolean;
  rpm?: number;
  tbw?: number;
  readMBs?: number;
  writeMBs?: number;
  dramCache?: boolean;
}

export interface PsuSpec {
  watts?: number;
  efficiency?: PsuEfficiency;
  modularity?: 'Full' | 'Semi' | 'Non-modular';
  formFactor?: string;
  atx3?: boolean;
  connectors12vhpwr?: number;
}

export interface DisplaySpec {
  sizeInches?: number;
  width?: number;
  height?: number;
  refreshHz?: number;
  panel?: PanelType;
  responseMs?: number;
  curved?: boolean;
  aspect?: string;
  hdr?: string;
  sync?: string;
  touchscreen?: boolean;
  usbcPowerW?: number;
}

export interface MotherboardSpec {
  socket?: string;
  chipset?: string;
  formFactor?: MbFormFactor;
  memoryType?: MemoryType;
  memorySlots?: number;
  maxMemoryGB?: number;
  m2Slots?: number;
  sataPorts?: number;
  pcieGen?: number;
  lanSpeed?: string;
  wifi?: boolean;
}

export interface CaseSpec {
  type?: string;
  supportedFormFactors?: MbFormFactor[];
  maxGpuMm?: number;
  maxCoolerMm?: number;
  radiatorSupport?: string[];
  bays35?: number;
  bays25?: number;
  volumeL?: number;
  color?: string;
  rgb?: boolean;
}

export interface CoolerSpec {
  type?: string;
  sockets?: string[];
  heightMm?: number;
  radiatorMm?: number;
  tdpRating?: number;
  fanCount?: number;
  fanSizeMm?: number;
  noiseDba?: number;
  rgb?: boolean;
}

export interface FanSpec {
  sizeMm?: number;
  thicknessMm?: number;
  rpmMax?: number;
  cfm?: number;
  staticPressure?: number;
  noiseDba?: number;
  connector?: string;
  packCount?: number;
  rgb?: boolean;
}

export interface NetworkSpec {
  class?: string;
  speed?: string;
  ports?: number;
  interface?: string;
  chipset?: string;
  poe?: boolean;
}

export interface PeripheralSpec {
  switchType?: string;
  layout?: string;
  size?: string;
  wireless?: boolean;
  hotswap?: boolean;
  dpi?: number;
  weightG?: number;
  sensor?: string;
}

/** Specs for a fully-assembled machine. */
export interface PcSpecs {
  configuration?: import('../parse/configuration.js').Configuration;
  kind: 'pc';
  systemType?: SystemType;
  brand?: string;
  modelLine?: string;
  cpu?: CpuSpec;
  gpu?: GpuSpec;
  memory?: MemorySpec;
  storage?: StorageSpec[];
  storageTotalGB?: number;
  psu?: PsuSpec;
  motherboard?: MotherboardSpec;
  display?: DisplaySpec;
  os?: OperatingSystem;
  includes?: PcIncludeId[];
  faults?: FaultTypeId[];
  /** Rough system performance index; v2 Benchmarks replaces this. */
  perfIndex?: number;
}

/** Specs for a component or peripheral. */
export interface PartSpecs {
  attributes?: HardwareAttributes;
  attributeVersion?: string;
  attributeConflicts?: string[];
  kind: 'part';
  category?: PartCategory;
  brand?: string;
  model?: string;
  mpn?: string;
  cpu?: CpuSpec;
  gpu?: GpuSpec;
  memory?: MemorySpec;
  storage?: StorageSpec;
  psu?: PsuSpec;
  motherboard?: MotherboardSpec;
  display?: DisplaySpec;
  case?: CaseSpec;
  cooler?: CoolerSpec;
  fan?: FanSpec;
  network?: NetworkSpec;
  peripheral?: PeripheralSpec;
  quantity?: number;
  perfIndex?: number;
}

export type Specs = PcSpecs | PartSpecs;

/** Per-field provenance, keyed by dotted spec path ("cpu.model"). */
export type SpecProvenance = Record<string, { confidence: number; source: SpecSource }>;

export interface ProviderRef {
  id: string;
  name: string;
  tier: string;
  region?: string;
  favicon?: string;
}

export interface Score {
  fxAsOf?: number | null;
  comparison?: import('../rank/quote.js').PriceComparison;
  relevance: number;
  value: number;
  trust: number;
  composite: number;
  /** % below the cohort median total price; negative means above. */
  valueDeltaPct?: number;
}

/** Terms apply to the entire offer. Stock quantity and kit layout are independent. */
export interface OfferTerms {
  isLot?: boolean;
  lotSize?: number;
  lotSizeSource?: 'structured' | 'title';
  buyerPremiumPercent?: number;
  /** Absolute premium in the original currency. Never add this twice if a rate is also quoted. */
  buyerPremium?: Money;
  pickupAvailable?: boolean;
  pickupTerms?: string;
  warrantyTerms?: string;
  damageNotes?: string;
  /** Last published UTC calendar day when no exact time is available. */
  endsOn?: string;
}

export interface Listing extends OfferTerms {
  id: string;
  externalId: string;
  provider: ProviderRef;
  kind: ListingKind;
  url: string;
  title: string;
  cleanTitle: string;
  description?: string;
  images: Image[];
  price: Money;
  priceConverted?: Money;
  originalPrice?: Money;
  discountPct?: number;
  shipping: Shipping;
  /** Present only when shipping is known, excluding taxes and unreported fees. */
  totalPrice?: Money;
  totalPriceConverted?: Money;
  /** False when the condition code is only a compatibility fallback. */
  conditionKnown?: boolean;
  condition: Condition;
  conditionRaw?: string;
  quantity?: number;
  /** Explicit supplier signal only. A search hit alone cannot verify availability. */
  availability?: 'active' | 'unavailable' | 'removed' | 'discontinued';
  listingType: ListingType;
  auction?: AuctionInfo;
  seller: Seller;
  location?: Location;
  postedAt?: string;
  endsAt?: string;
  /** Capture timestamp. A cached provider attempt has no new capture time. */
  fetchedAt?: string;
  readWarning?: 'cached' | 'incomplete' | 'unmeasured';
  specs: Specs;
  category?: PartCategory;
  systemType?: SystemType;
  provenance?: SpecProvenance;
  flags: ListingFlagId[];
  score: Score;
  groupId?: string;
  identifiers?: { mpn?: string; upc?: string; ean?: string; gtin?: string; asin?: string; sku?: string };
  raw?: unknown;
}

/** A deduped cluster: one row in the UI, N provider sources behind it. */
export interface ListingGroup {
  id: string;
  primary: Listing;
  sources: Listing[];
  /** Native amounts only. Item-only comparisons omit unknown shipping. */
  bestPrice: Money;
  priceBasis: 'item' | 'with_shipping';
  match: {
    kind: 'same_listing';
    sellerLabel: string;
    gtin?: string;
  };
  priceSpreadPct?: number;
  providerIds: string[];
}
