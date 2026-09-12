import type { Listing } from '../types/listing.js';
import type { CommonQuery, PartQuery, PcQuery, SearchQuery } from '../types/query.js';
import { CONDITION_RANK, expandConditionGroups } from '../taxonomy/condition.js';
import { convert } from '../normalize/money.js';

const usd = (l: Listing) => convert(l.totalPrice ?? l.price, 'USD').amount;

function passCommon(l: Listing, q: CommonQuery): boolean {
  if (q.excludeTerms?.length) {
    const hay = l.title.toLowerCase();
    if (q.excludeTerms.some((t) => hay.includes(t.toLowerCase()))) return false;
  }
  if (q.q && q.exactPhrase) {
    const hay = (q.titleOnly ? l.title : `${l.title} ${l.description ?? ''}`).toLowerCase();
    if (!hay.includes(q.q.toLowerCase())) return false;
  }
  const price = usd(l);
  if (q.priceMin !== undefined && price < q.priceMin) return false;
  if (q.priceMax !== undefined && price > q.priceMax) return false;
  if (q.maxShipping !== undefined) {
    const ship = l.shipping.cost ? convert(l.shipping.cost, 'USD').amount : 0;
    if (ship > q.maxShipping) return false;
  }
  if (q.discountMinPct !== undefined && (l.discountPct ?? 0) < q.discountMinPct) return false;

  const allowedConditions = new Set([
    ...(q.conditions ?? []),
    ...expandConditionGroups(q.conditionGroups ?? []),
  ]);
  if (allowedConditions.size && !allowedConditions.has(l.condition)) return false;

  if (q.listingTypes?.length && !q.listingTypes.includes(l.listingType)) return false;
  if (q.endingWithinHours !== undefined && l.endsAt) {
    const hrs = (new Date(l.endsAt).getTime() - Date.now()) / 3_600_000;
    if (hrs > q.endingWithinHours || hrs < 0) return false;
  }
  if (q.listedWithinHours !== undefined && l.postedAt) {
    const hrs = (Date.now() - new Date(l.postedAt).getTime()) / 3_600_000;
    if (hrs > q.listedWithinHours) return false;
  }
  if (q.hasImages && l.images.length === 0) return false;
  if (q.excludeBundles && l.flags.includes('bundle')) return false;
  if (q.excludeLots && l.flags.includes('lot')) return false;
  if (q.excludeMining && l.flags.includes('mining')) return false;

  if (q.sellerTypes?.length && !q.sellerTypes.includes(l.seller.type)) return false;
  if (q.minSellerRating !== undefined && (l.seller.rating ?? 0) < q.minSellerRating) return false;
  if (q.minFeedbackCount !== undefined && (l.seller.ratingCount ?? 0) < q.minFeedbackCount) return false;
  if (q.topRatedOnly && !l.seller.topRated) return false;
  if (q.excludeSellers?.length && l.seller.name && q.excludeSellers.includes(l.seller.name)) return false;

  if (q.countries?.length && l.location?.country && !q.countries.includes(l.location.country)) return false;
  if (q.excludeCountries?.length && l.location?.country && q.excludeCountries.includes(l.location.country)) return false;
  if (q.localPickupOnly !== undefined && Boolean(l.shipping.localPickupOnly) !== q.localPickupOnly) return false;
  if (q.radiusKm !== undefined && l.location?.distanceKm !== undefined && l.location.distanceKm > q.radiusKm) return false;

  return true;
}

function passPc(l: Listing, q: PcQuery): boolean {
  if (l.kind !== 'pc' || l.specs.kind !== 'pc') return false;
  const s = l.specs;
  if (q.systemTypes?.length && (!s.systemType || !q.systemTypes.includes(s.systemType))) return false;
  if (q.brands?.length && (!s.brand || !q.brands.includes(s.brand))) return false;

  if (q.cpuBrands?.length && (!s.cpu?.brand || !q.cpuBrands.includes(s.cpu.brand))) return false;
  if (q.cpuFamilies?.length && (!s.cpu?.family || !q.cpuFamilies.includes(s.cpu.family))) return false;
  if (q.cpuGenMin !== undefined && (s.cpu?.gen ?? 0) < q.cpuGenMin) return false;
  if (q.cpuGenMax !== undefined && (s.cpu?.gen ?? Infinity) > q.cpuGenMax) return false;
  if (q.coresMin !== undefined && (s.cpu?.cores ?? 0) < q.coresMin) return false;
  if (q.threadsMin !== undefined && (s.cpu?.threads ?? 0) < q.threadsMin) return false;
  if (q.cpuSockets?.length && (!s.cpu?.socket || !q.cpuSockets.includes(s.cpu.socket))) return false;
  if (q.cpuTierMin !== undefined && (s.cpu?.tier ?? 0) < q.cpuTierMin) return false;

  if (q.requireDiscreteGpu && (!s.gpu || s.gpu.integrated)) return false;
  if (q.allowIntegrated === false && s.gpu?.integrated) return false;
  if (q.gpuBrands?.length && (!s.gpu?.brand || !q.gpuBrands.includes(s.gpu.brand))) return false;
  if (q.gpuSeries?.length && (!s.gpu?.series || !q.gpuSeries.includes(s.gpu.series))) return false;
  if (q.vramMinGB !== undefined && (s.gpu?.vramGB ?? 0) < q.vramMinGB) return false;
  if (q.vramMaxGB !== undefined && (s.gpu?.vramGB ?? Infinity) > q.vramMaxGB) return false;
  if (q.gpuTierMin !== undefined && (s.gpu?.tier ?? 0) < q.gpuTierMin) return false;

  if (q.ramMinGB !== undefined && (s.memory?.totalGB ?? 0) < q.ramMinGB) return false;
  if (q.ramMaxGB !== undefined && (s.memory?.totalGB ?? Infinity) > q.ramMaxGB) return false;
  if (q.ramTypes?.length && (!s.memory?.type || !q.ramTypes.includes(s.memory.type))) return false;
  if (q.ramSpeedMin !== undefined && (s.memory?.speedMTs ?? 0) < q.ramSpeedMin) return false;
  if (q.ecc && !s.memory?.ecc) return false;

  const totalStorage = s.storageTotalGB ?? 0;
  if (q.storageMinGB !== undefined && totalStorage < q.storageMinGB) return false;
  if (q.storageMaxGB !== undefined && totalStorage > q.storageMaxGB) return false;
  if (q.requireSSD && !s.storage?.some((d) => d.media === 'ssd_sata' || d.media === 'nvme')) return false;
  if (q.requireNVMe && !s.storage?.some((d) => d.media === 'nvme')) return false;
  if (q.requireHDD && !s.storage?.some((d) => d.media === 'hdd')) return false;
  if (q.driveCountMin !== undefined && (s.storage?.length ?? 0) < q.driveCountMin) return false;

  if (q.psuWattsMin !== undefined && (s.psu?.watts ?? 0) < q.psuWattsMin) return false;
  if (q.psuWattsMax !== undefined && (s.psu?.watts ?? Infinity) > q.psuWattsMax) return false;
  if (q.psuEfficiency?.length && (!s.psu?.efficiency || !q.psuEfficiency.includes(s.psu.efficiency))) return false;

  if (q.os?.length && (!s.os || !q.os.includes(s.os))) return false;

  if (q.screenSizeMin !== undefined && (s.display?.sizeInches ?? 0) < q.screenSizeMin) return false;
  if (q.screenSizeMax !== undefined && (s.display?.sizeInches ?? Infinity) > q.screenSizeMax) return false;
  if (q.refreshMin !== undefined && (s.display?.refreshHz ?? 0) < q.refreshMin) return false;
  if (q.panelTypes?.length && (!s.display?.panel || !q.panelTypes.includes(s.display.panel))) return false;
  if (q.touchscreen && !s.display?.touchscreen) return false;

  if (q.includes?.length && !q.includes.every((i) => s.includes?.includes(i))) return false;
  if (q.faultTypes?.length && !q.faultTypes.some((f) => s.faults?.includes(f))) return false;
  if (q.untestedOk === false && s.faults?.includes('untested')) return false;
  if (q.perfIndexMin !== undefined && (s.perfIndex ?? 0) < q.perfIndexMin) return false;

  return true;
}

function passPart(l: Listing, q: PartQuery): boolean {
  if (l.kind !== 'part' || l.specs.kind !== 'part') return false;
  const s = l.specs;
  if (q.category && s.category !== q.category) return false;
  if (q.brands?.length && (!s.brand || !q.brands.includes(s.brand))) return false;
  if (q.mpn && s.mpn?.toLowerCase() !== q.mpn.toLowerCase()) return false;

  if (s.cpu) {
    if (q.cpuBrands?.length && (!s.cpu.brand || !q.cpuBrands.includes(s.cpu.brand))) return false;
    if (q.cpuFamilies?.length && (!s.cpu.family || !q.cpuFamilies.includes(s.cpu.family))) return false;
    if (q.cpuSockets?.length && (!s.cpu.socket || !q.cpuSockets.includes(s.cpu.socket))) return false;
    if (q.coresMin !== undefined && (s.cpu.cores ?? 0) < q.coresMin) return false;
    if (q.threadsMin !== undefined && (s.cpu.threads ?? 0) < q.threadsMin) return false;
    if (q.cpuGenMin !== undefined && (s.cpu.gen ?? 0) < q.cpuGenMin) return false;
    if (q.cpuGenMax !== undefined && (s.cpu.gen ?? Infinity) > q.cpuGenMax) return false;
    if (q.tdpMax !== undefined && (s.cpu.tdp ?? 0) > q.tdpMax) return false;
    if (q.requireIgpu && !s.cpu.igpu) return false;
    if (q.unlockedOnly && !s.cpu.unlocked) return false;
    if (q.cpuTierMin !== undefined && (s.cpu.tier ?? 0) < q.cpuTierMin) return false;
  }

  if (s.gpu) {
    if (q.gpuBrands?.length && (!s.gpu.brand || !q.gpuBrands.includes(s.gpu.brand))) return false;
    if (q.gpuSeries?.length && (!s.gpu.series || !q.gpuSeries.includes(s.gpu.series))) return false;
    if (q.vramMinGB !== undefined && (s.gpu.vramGB ?? 0) < q.vramMinGB) return false;
    if (q.vramMaxGB !== undefined && (s.gpu.vramGB ?? Infinity) > q.vramMaxGB) return false;
    if (q.gpuTierMin !== undefined && (s.gpu.tier ?? 0) < q.gpuTierMin) return false;
    if (q.gpuLengthMaxMm !== undefined && (s.gpu.lengthMm ?? 0) > q.gpuLengthMaxMm) return false;
  }

  if (s.motherboard) {
    if (q.chipsets?.length && (!s.motherboard.chipset || !q.chipsets.includes(s.motherboard.chipset))) return false;
    if (q.mbFormFactors?.length && (!s.motherboard.formFactor || !q.mbFormFactors.includes(s.motherboard.formFactor))) return false;
    if (q.memorySlotsMin !== undefined && (s.motherboard.memorySlots ?? 0) < q.memorySlotsMin) return false;
    if (q.m2SlotsMin !== undefined && (s.motherboard.m2Slots ?? 0) < q.m2SlotsMin) return false;
    if (q.sataPortsMin !== undefined && (s.motherboard.sataPorts ?? 0) < q.sataPortsMin) return false;
    if (q.requireWifi && !s.motherboard.wifi) return false;
  }

  if (s.memory) {
    if (q.memoryTypes?.length && (!s.memory.type || !q.memoryTypes.includes(s.memory.type))) return false;
    if (q.memoryFormFactors?.length && (!s.memory.formFactor || !q.memoryFormFactors.includes(s.memory.formFactor))) return false;
    if (q.memoryTotalMinGB !== undefined && (s.memory.totalGB ?? 0) < q.memoryTotalMinGB) return false;
    if (q.memoryTotalMaxGB !== undefined && (s.memory.totalGB ?? Infinity) > q.memoryTotalMaxGB) return false;
    if (q.memorySpeedMin !== undefined && (s.memory.speedMTs ?? 0) < q.memorySpeedMin) return false;
    if (q.casMax !== undefined && (s.memory.cas ?? Infinity) > q.casMax) return false;
    if (q.requireEcc && !s.memory.ecc) return false;
    if (q.requireRegistered && !s.memory.registered) return false;
  }

  if (s.storage) {
    if (q.storageMedia?.length && (!s.storage.media || !q.storageMedia.includes(s.storage.media))) return false;
    if (q.storageFormFactors?.length && (!s.storage.formFactor || !q.storageFormFactors.includes(s.storage.formFactor))) return false;
    if (q.capacityMinGB !== undefined && s.storage.capacityGB < q.capacityMinGB) return false;
    if (q.capacityMaxGB !== undefined && s.storage.capacityGB > q.capacityMaxGB) return false;
    if (q.rpmMin !== undefined && (s.storage.rpm ?? 0) < q.rpmMin) return false;
    if (q.tbwMin !== undefined && (s.storage.tbw ?? 0) < q.tbwMin) return false;
    if (q.readMin !== undefined && (s.storage.readMBs ?? 0) < q.readMin) return false;
    if (q.requireDram && !s.storage.dramCache) return false;
  }

  if (s.psu) {
    if (q.wattsMin !== undefined && (s.psu.watts ?? 0) < q.wattsMin) return false;
    if (q.wattsMax !== undefined && (s.psu.watts ?? Infinity) > q.wattsMax) return false;
    if (q.psuEfficiency?.length && (!s.psu.efficiency || !q.psuEfficiency.includes(s.psu.efficiency))) return false;
    if (q.psuModularity?.length && (!s.psu.modularity || !q.psuModularity.includes(s.psu.modularity))) return false;
    if (q.requireAtx3 && !s.psu.atx3) return false;
    if (q.min12vhpwr !== undefined && (s.psu.connectors12vhpwr ?? 0) < q.min12vhpwr) return false;
  }

  if (s.case) {
    if (q.caseTypes?.length && (!s.case.type || !q.caseTypes.includes(s.case.type))) return false;
    if (q.maxGpuMmMin !== undefined && (s.case.maxGpuMm ?? 0) < q.maxGpuMmMin) return false;
    if (q.maxCoolerMmMin !== undefined && (s.case.maxCoolerMm ?? 0) < q.maxCoolerMmMin) return false;
    if (q.bays35Min !== undefined && (s.case.bays35 ?? 0) < q.bays35Min) return false;
  }

  if (s.cooler) {
    if (q.coolerTypes?.length && (!s.cooler.type || !q.coolerTypes.includes(s.cooler.type))) return false;
    if (q.coolerHeightMaxMm !== undefined && (s.cooler.heightMm ?? 0) > q.coolerHeightMaxMm) return false;
    if (q.radiatorSizeMm?.length && (!s.cooler.radiatorMm || !q.radiatorSizeMm.includes(s.cooler.radiatorMm))) return false;
    if (q.noiseMaxDba !== undefined && (s.cooler.noiseDba ?? 0) > q.noiseMaxDba) return false;
    if (q.rgb !== undefined && Boolean(s.cooler.rgb) !== q.rgb) return false;
  }

  if (s.fan) {
    if (q.fanSizeMm?.length && (!s.fan.sizeMm || !q.fanSizeMm.includes(s.fan.sizeMm))) return false;
    if (q.noiseMaxDba !== undefined && (s.fan.noiseDba ?? 0) > q.noiseMaxDba) return false;
    if (q.rgb !== undefined && Boolean(s.fan.rgb) !== q.rgb) return false;
  }

  if (s.display) {
    if (q.screenSizeMin !== undefined && (s.display.sizeInches ?? 0) < q.screenSizeMin) return false;
    if (q.screenSizeMax !== undefined && (s.display.sizeInches ?? Infinity) > q.screenSizeMax) return false;
    if (q.refreshMin !== undefined && (s.display.refreshHz ?? 0) < q.refreshMin) return false;
    if (q.panelTypes?.length && (!s.display.panel || !q.panelTypes.includes(s.display.panel))) return false;
    if (q.responseMaxMs !== undefined && (s.display.responseMs ?? Infinity) > q.responseMaxMs) return false;
    if (q.curved !== undefined && Boolean(s.display.curved) !== q.curved) return false;
    if (q.usbcPowerMin !== undefined && (s.display.usbcPowerW ?? 0) < q.usbcPowerMin) return false;
  }

  if (s.network) {
    if (q.networkClass?.length && (!s.network.class || !q.networkClass.includes(s.network.class))) return false;
    if (q.networkSpeed?.length && (!s.network.speed || !q.networkSpeed.includes(s.network.speed))) return false;
    if (q.portsMin !== undefined && (s.network.ports ?? 0) < q.portsMin) return false;
  }

  if (s.peripheral) {
    if (q.switchTypes?.length && (!s.peripheral.switchType || !q.switchTypes.includes(s.peripheral.switchType))) return false;
    if (q.keyboardSizes?.length && (!s.peripheral.size || !q.keyboardSizes.includes(s.peripheral.size))) return false;
    if (q.wireless !== undefined && Boolean(s.peripheral.wireless) !== q.wireless) return false;
    if (q.hotswap !== undefined && Boolean(s.peripheral.hotswap) !== q.hotswap) return false;
    if (q.dpiMin !== undefined && (s.peripheral.dpi ?? 0) < q.dpiMin) return false;
    if (q.weightMaxG !== undefined && (s.peripheral.weightG ?? Infinity) > q.weightMaxG) return false;
  }

  return true;
}

/** Applies whatever facets a provider could NOT push down server-side. */
export function passesQuery(listing: Listing, query: SearchQuery): boolean {
  if (!passCommon(listing, query)) return false;
  return query.mode === 'pc' ? passPc(listing, query) : passPart(listing, query);
}

export function filterListings(listings: Listing[], query: SearchQuery): Listing[] {
  return listings.filter((l) => passesQuery(l, query));
}
