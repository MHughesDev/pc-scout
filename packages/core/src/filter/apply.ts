import { comparePrice, limitBasis } from '../rank/quote.js';
import { matchesAttributes } from '../hardware/filters.js';
import { endDayPassed, unavailableOffer } from '../lifecycle.js';
import type { Listing } from '../types/listing.js';
import type { CommonQuery, PartQuery, PcQuery, SearchQuery } from '../types/query.js';
import { CONDITIONS, expandConditionGroups } from '../taxonomy/condition.js';
import { tryConvert } from '../normalize/money.js';

function matchesModel(actual: string | undefined, requested: string): boolean {
  const key = (t: string) => t.toLowerCase().replace(/[\s-]/g, '');
  return !!actual && key(actual) === key(requested);
}

function passCommon(l: Listing, q: CommonQuery): boolean {
  if (q.excludeTerms?.length) {
    const hay = l.title.toLowerCase();
    if (q.excludeTerms.some((t) => hay.includes(t.toLowerCase()))) return false;
  }
  if (q.q && q.exactPhrase) {
    const hay = (q.titleOnly ? l.title : `${l.title} ${l.description ?? ''}`).toLowerCase();
    if (!hay.includes(q.q.toLowerCase())) return false;
  }
  const currency = q.currency ?? 'USD';
  if (q.priceMin !== undefined || q.priceMax !== undefined) {
    const price = comparePrice(l,limitBasis(q),currency,q.shipsTo).amount?.amount;
    if (price === undefined || (q.priceMin !== undefined && price < q.priceMin) ||
        (q.priceMax !== undefined && price > q.priceMax)) return false;
  }
  if (q.maxShipping !== undefined) {
    const ship = l.shipping.free ? 0 : l.shipping.cost && tryConvert(l.shipping.cost, currency)?.amount;
    if (l.shipping.localPickupOnly || ship === undefined || ship > q.maxShipping) return false;
  }
  if (q.discountMinPct !== undefined && (l.discountPct ?? 0) < q.discountMinPct) return false;

  const allowed = q.conditions?.length ? q.conditions : expandConditionGroups(q.conditionGroups ?? []);
  if (allowed.length && !allowed.includes(l.condition)) return false;
  if (l.conditionKnown === false && allowed.length && !CONDITIONS.every((c) => allowed.includes(c))) return false;
  if (unavailableOffer(l)) return false;
  if (l.quantity !== undefined && (!Number.isFinite(l.quantity) || l.quantity < 0)) return false;
  if (l.listingType === 'wanted' && !q.listingTypes?.includes('wanted')) return false;
  if (q.listingTypes?.length && !q.listingTypes.includes(l.listingType)) return false;
  if (l.endsAt && !(Date.parse(l.endsAt) > Date.now())) return false;
  if (!l.endsAt && l.endsOn && endDayPassed(l.endsOn)) return false;
  if (q.endingWithinHours !== undefined) {
    if (!l.endsAt || l.listingType !== 'auction') return false;
    if (Date.parse(l.endsAt) - Date.now() > q.endingWithinHours * 3_600_000) return false;
  }
  if (q.listedWithinHours !== undefined) {
    if (!l.postedAt) return false;
    const hrs = (Date.now() - Date.parse(l.postedAt)) / 3_600_000;
    if (!Number.isFinite(hrs) || hrs < 0 || hrs > q.listedWithinHours) return false;
  }
  if (q.hasImages && l.images.length === 0) return false;
  if (q.excludeBundles && l.flags.includes('bundle')) return false;
  if (q.excludeLots && (l.isLot || l.flags.includes('lot'))) return false;
  if (q.excludeMining && l.flags.includes('mining')) return false;

  if (q.sellerTypes?.length && !q.sellerTypes.includes(l.seller.type)) return false;
  if (q.minSellerRating !== undefined) {
    const min = q.minSellerRating > 1 ? q.minSellerRating / 100 : q.minSellerRating;
    if (l.seller.rating === undefined || l.seller.rating < min) return false;
  }
  if (q.minFeedbackCount !== undefined && (l.seller.ratingCount ?? 0) < q.minFeedbackCount) return false;
  if (q.topRatedOnly && !l.seller.topRated) return false;
  if (q.excludeSellers?.length && l.seller.name && q.excludeSellers.includes(l.seller.name)) return false;

  if (q.countries?.length && (!l.location?.country || !q.countries.includes(l.location.country))) return false;
  if (q.shipsTo && !l.shipping.shipsTo?.includes(q.shipsTo)) return false;
  if (q.excludeCountries?.length && l.location?.country && q.excludeCountries.includes(l.location.country)) return false;
  if (q.localPickupOnly !== undefined && Boolean(l.shipping.localPickupOnly) !== q.localPickupOnly) return false;
  if (q.radiusKm !== undefined && (l.location?.distanceKm === undefined || l.location.distanceKm > q.radiusKm)) return false;

  return true;
}

function passPc(l: Listing, q: PcQuery): boolean {
  if (l.kind !== 'pc' || l.specs.kind !== 'pc') return false;
  const s = l.specs;
  if (q.systemTypes?.length && (!s.systemType || !q.systemTypes.includes(s.systemType))) return false;
  if (q.brands?.length && (!s.brand || !q.brands.includes(s.brand))) return false;

  if (q.cpuModel && !matchesModel(s.cpu?.model, q.cpuModel)) return false;
  if (q.gpuModel && !matchesModel(s.gpu?.model, q.gpuModel)) return false;
  if (q.cpuBrands?.length && (!s.cpu?.brand || !q.cpuBrands.includes(s.cpu.brand))) return false;
  if (q.cpuFamilies?.length && (!s.cpu?.family || !q.cpuFamilies.includes(s.cpu.family))) return false;
  if (q.cpuGenMin !== undefined && (s.cpu?.gen ?? 0) < q.cpuGenMin) return false;
  if (q.cpuGenMax !== undefined && (s.cpu?.gen ?? Infinity) > q.cpuGenMax) return false;
  if (q.coresMin !== undefined && (s.cpu?.cores ?? 0) < q.coresMin) return false;
  if (q.threadsMin !== undefined && (s.cpu?.threads ?? 0) < q.threadsMin) return false;
  if (q.cpuSockets?.length && (!s.cpu?.socket || !q.cpuSockets.includes(s.cpu.socket))) return false;
  if (q.cpuTierMin !== undefined && (s.cpu?.tier ?? 0) < q.cpuTierMin) return false;

  if (q.requireDiscreteGpu && (s.gpu?.integrated !== false || l.flags.includes('no_gpu'))) return false;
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
  if (q.storageMaxGB !== undefined && (s.storageTotalGB === undefined || totalStorage > q.storageMaxGB)) return false;
  if (q.requireSSD && !s.storage?.some((d) => d.solidState || d.media === 'ssd_sata' || d.media === 'nvme')) return false;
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
  if (!matchesAttributes(l, q)) return false;
  if (q.brands?.length && (!s.brand || !q.brands.includes(s.brand))) return false;
  if (q.mpn && (l.identifiers?.mpn ?? s.mpn)?.toLowerCase() !== q.mpn.toLowerCase()) return false;
  // Even loose keyword search must respect an explicit RAM generation and layout.
  if (q.q && s.category === 'memory') {
    const generation = q.q.match(/\b(?:LP)?DDR[2345]X?\b/i);
    if (generation && generation[0].toUpperCase() !== s.memory?.type) return false;
    const kit = q.q.match(/\b(\d{1,2})\s*[x×]\s*(\d{1,3})\s*(?:gb)?\b/i);
    if (kit && (s.memory?.modules !== Number(kit[1]) || s.memory?.moduleGB !== Number(kit[2]))) return false;
  }

  // A requested attribute must be present. Missing spec blocks used to
  // bypass every filter in that block, including kit size and memory type.
  if (!s.cpu && (q.cpuBrands?.length || q.cpuFamilies?.length || q.coresMin !== undefined ||
    q.threadsMin !== undefined || q.cpuGenMin !== undefined || q.cpuGenMax !== undefined ||
    q.tdpMax !== undefined || q.requireIgpu || q.unlockedOnly || q.cpuTierMin !== undefined)) return false;
  if (q.cpuSockets?.length && !q.cpuSockets.includes(s.cpu?.socket ?? s.motherboard?.socket ?? '')) return false;
  if (!s.gpu && (q.gpuBrands?.length || q.gpuSeries?.length || q.gpuSegment?.length || q.gpuModel ||
    q.vramMinGB !== undefined || q.vramMaxGB !== undefined || q.gpuTierMin !== undefined ||
    q.gpuLengthMaxMm !== undefined)) return false;
  if (q.excludeMiningCards && l.flags.includes('mining')) return false;
  if (!s.motherboard && (q.chipsets?.length || q.mbFormFactors?.length || q.memorySlotsMin !== undefined ||
    q.m2SlotsMin !== undefined || q.sataPortsMin !== undefined || q.requireWifi)) return false;
  if (!s.memory && (q.memoryTypes?.length || q.memoryFormFactors?.length || q.memoryTotalMinGB !== undefined ||
    q.memoryTotalMaxGB !== undefined || q.memorySpeedMin !== undefined || q.casMax !== undefined ||
    q.moduleCount !== undefined || q.requireEcc || q.requireRegistered)) return false;
  if (!s.storage && (q.storageMedia?.length || q.storageFormFactors?.length || q.capacityMinGB !== undefined ||
    q.capacityMaxGB !== undefined || q.rpmMin !== undefined || q.tbwMin !== undefined || q.readMin !== undefined ||
    q.requireDram || q.nandTypes?.length || q.enterpriseOnly)) return false;
  if (!s.psu && (q.wattsMin !== undefined || q.wattsMax !== undefined || q.psuEfficiency?.length ||
    q.psuModularity?.length || q.psuFormFactors?.length || q.requireAtx3 || q.min12vhpwr !== undefined)) return false;
  if (!s.case && (q.caseTypes?.length || q.caseSupports?.length || q.maxGpuMmMin !== undefined ||
    q.maxCoolerMmMin !== undefined || q.radiatorSupport?.length || q.bays35Min !== undefined)) return false;
  if (!s.cooler && (q.coolerTypes?.length || q.coolerSockets?.length || q.coolerHeightMaxMm !== undefined ||
    q.radiatorSizeMm?.length)) return false;
  if (!s.fan && q.fanSizeMm?.length) return false;
  if (!s.cooler && !s.fan && (q.noiseMaxDba !== undefined || q.rgb !== undefined)) return false;
  if (!s.display && (q.screenSizeMin !== undefined || q.screenSizeMax !== undefined || q.refreshMin !== undefined ||
    q.panelTypes?.length || q.responseMaxMs !== undefined || q.curved !== undefined ||
    q.usbcPowerMin !== undefined || q.syncTypes?.length)) return false;
  if (!s.network && (q.networkClass?.length || q.networkSpeed?.length || q.portsMin !== undefined)) return false;
  if (!s.peripheral && (q.switchTypes?.length || q.keyboardSizes?.length || q.wireless !== undefined ||
    q.hotswap !== undefined || q.dpiMin !== undefined || q.weightMaxG !== undefined)) return false;

  if (s.cpu) {
    if (q.cpuBrands?.length && (!s.cpu.brand || !q.cpuBrands.includes(s.cpu.brand))) return false;
    if (q.cpuFamilies?.length && (!s.cpu.family || !q.cpuFamilies.includes(s.cpu.family))) return false;
    if (q.coresMin !== undefined && (s.cpu.cores ?? 0) < q.coresMin) return false;
    if (q.threadsMin !== undefined && (s.cpu.threads ?? 0) < q.threadsMin) return false;
    if (q.cpuGenMin !== undefined && (s.cpu.gen ?? 0) < q.cpuGenMin) return false;
    if (q.cpuGenMax !== undefined && (s.cpu.gen ?? Infinity) > q.cpuGenMax) return false;
    if (q.tdpMax !== undefined && (s.cpu.tdp ?? Infinity) > q.tdpMax) return false;
    if (q.requireIgpu && !s.cpu.igpu) return false;
    if (q.unlockedOnly && !s.cpu.unlocked) return false;
    if (q.cpuTierMin !== undefined && (s.cpu.tier ?? 0) < q.cpuTierMin) return false;
  }

  if (s.gpu) {
    if (q.gpuModel && !matchesModel(s.gpu.model, q.gpuModel)) return false;
    if (q.gpuSegment?.length && !q.gpuSegment.some((segment) => segment === s.gpu?.segment)) return false;
    if (q.gpuBrands?.length && (!s.gpu.brand || !q.gpuBrands.includes(s.gpu.brand))) return false;
    if (q.gpuSeries?.length && (!s.gpu.series || !q.gpuSeries.includes(s.gpu.series))) return false;
    if (q.vramMinGB !== undefined && (s.gpu.vramGB ?? 0) < q.vramMinGB) return false;
    if (q.vramMaxGB !== undefined && (s.gpu.vramGB ?? Infinity) > q.vramMaxGB) return false;
    if (q.gpuTierMin !== undefined && (s.gpu.tier ?? 0) < q.gpuTierMin) return false;
    if (q.gpuLengthMaxMm !== undefined && (s.gpu.lengthMm ?? Infinity) > q.gpuLengthMaxMm) return false;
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
    if (q.moduleCount !== undefined && s.memory.modules !== q.moduleCount) return false;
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
    if (q.enterpriseOnly && !s.storage.enterprise) return false;
    if (q.nandTypes?.length && !q.nandTypes.includes(s.storage.nand ?? '')) return false;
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
    if (q.psuFormFactors?.length && !q.psuFormFactors.includes(s.psu.formFactor ?? '')) return false;
    if (q.wattsMin !== undefined && (s.psu.watts ?? 0) < q.wattsMin) return false;
    if (q.wattsMax !== undefined && (s.psu.watts ?? Infinity) > q.wattsMax) return false;
    if (q.psuEfficiency?.length && (!s.psu.efficiency || !q.psuEfficiency.includes(s.psu.efficiency))) return false;
    if (q.psuModularity?.length && (!s.psu.modularity || !q.psuModularity.includes(s.psu.modularity))) return false;
    if (q.requireAtx3 && !s.psu.atx3) return false;
    if (q.min12vhpwr !== undefined && (s.psu.connectors12vhpwr ?? 0) < q.min12vhpwr) return false;
  }

  if (s.case) {
    if (q.caseSupports?.length && !q.caseSupports.every((v) => s.case?.supportedFormFactors?.includes(v))) return false;
    if (q.radiatorSupport?.length && !q.radiatorSupport.every((v) => s.case?.radiatorSupport?.includes(v))) return false;
    if (q.caseTypes?.length && (!s.case.type || !q.caseTypes.includes(s.case.type))) return false;
    if (q.maxGpuMmMin !== undefined && (s.case.maxGpuMm ?? 0) < q.maxGpuMmMin) return false;
    if (q.maxCoolerMmMin !== undefined && (s.case.maxCoolerMm ?? 0) < q.maxCoolerMmMin) return false;
    if (q.bays35Min !== undefined && (s.case.bays35 ?? 0) < q.bays35Min) return false;
  }

  if (s.cooler) {
    if (q.coolerSockets?.length && !q.coolerSockets.some((v) => s.cooler?.sockets?.includes(v))) return false;
    if (q.coolerTypes?.length && (!s.cooler.type || !q.coolerTypes.includes(s.cooler.type))) return false;
    if (q.coolerHeightMaxMm !== undefined && (s.cooler.heightMm ?? Infinity) > q.coolerHeightMaxMm) return false;
    if (q.radiatorSizeMm?.length && (!s.cooler.radiatorMm || !q.radiatorSizeMm.includes(s.cooler.radiatorMm))) return false;
    if (q.noiseMaxDba !== undefined && (s.cooler.noiseDba ?? Infinity) > q.noiseMaxDba) return false;
    if (q.rgb !== undefined && s.cooler.rgb !== q.rgb) return false;
  }

  if (s.fan) {
    if (q.fanSizeMm?.length && (!s.fan.sizeMm || !q.fanSizeMm.includes(s.fan.sizeMm))) return false;
    if (q.noiseMaxDba !== undefined && (s.fan.noiseDba ?? Infinity) > q.noiseMaxDba) return false;
    if (q.rgb !== undefined && s.fan.rgb !== q.rgb) return false;
  }

  if (s.display) {
    if (q.syncTypes?.length && !q.syncTypes.includes(s.display.sync ?? '')) return false;
    if (q.screenSizeMin !== undefined && (s.display.sizeInches ?? 0) < q.screenSizeMin) return false;
    if (q.screenSizeMax !== undefined && (s.display.sizeInches ?? Infinity) > q.screenSizeMax) return false;
    if (q.refreshMin !== undefined && (s.display.refreshHz ?? 0) < q.refreshMin) return false;
    if (q.panelTypes?.length && (!s.display.panel || !q.panelTypes.includes(s.display.panel))) return false;
    if (q.responseMaxMs !== undefined && (s.display.responseMs ?? Infinity) > q.responseMaxMs) return false;
    if (q.curved !== undefined && s.display.curved !== q.curved) return false;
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
    if (q.wireless !== undefined && s.peripheral.wireless !== q.wireless) return false;
    if (q.hotswap !== undefined && s.peripheral.hotswap !== q.hotswap) return false;
    if (q.dpiMin !== undefined && (s.peripheral.dpi ?? 0) < q.dpiMin) return false;
    if (q.weightMaxG !== undefined && (s.peripheral.weightG ?? Infinity) > q.weightMaxG) return false;
  }

  return true;
}

// A strict filter may use only the specific fields verified by the source.
// An identified GPU does not make its inferred VRAM a structured observation.
const STRUCTURED_FIELDS: Record<string, string> = {
  tdpMax: 'cpu.tdp', requireIgpu: 'cpu.igpu', unlockedOnly: 'cpu.unlocked', gpuSegment: 'gpu.segment',
  gpuLengthMaxMm: 'gpu.lengthMm', chipsets: 'motherboard.chipset', mbFormFactors: 'motherboard.formFactor',
  memorySlotsMin: 'motherboard.memorySlots', m2SlotsMin: 'motherboard.m2Slots', sataPortsMin: 'motherboard.sataPorts',
  requireWifi: 'motherboard.wifi', storageMedia: 'storage.media', storageFormFactors: 'storage.formFactor',
  nandTypes: 'storage.nand', requireDram: 'storage.dramCache', tbwMin: 'storage.tbw', readMin: 'storage.readMBs',
  rpmMin: 'storage.rpm', enterpriseOnly: 'storage.enterprise', wattsMin: 'psu.watts', wattsMax: 'psu.watts',
  psuEfficiency: 'psu.efficiency', psuModularity: 'psu.modularity', psuFormFactors: 'psu.formFactor',
  requireAtx3: 'psu.atx3', min12vhpwr: 'psu.connectors12vhpwr', caseTypes: 'case.type',
  caseSupports: 'case.motherboardFormFactor', maxGpuMmMin: 'case.maxGpuMm', maxCoolerMmMin: 'case.maxCoolerMm',
  radiatorSupport: 'case.radiatorMm', bays35Min: 'case.bays35', coolerTypes: 'cooler.type',
  coolerSockets: 'cooler.socket', coolerHeightMaxMm: 'cooler.heightMm', radiatorSizeMm: 'cooler.radiatorMm',
  fanSizeMm: 'fan.sizeMm', noiseMaxDba: 'cooler.noiseDba', rgb: 'cooler.rgb', screenSizeMin: 'display.sizeInches',
  screenSizeMax: 'display.sizeInches', refreshMin: 'display.refreshHz', panelTypes: 'display.panel',
  responseMaxMs: 'display.responseMs', curved: 'display.curved', syncTypes: 'display.sync',
  usbcPowerMin: 'display.usbcPowerW', networkClass: 'network.class', networkSpeed: 'network.speed',
  portsMin: 'network.ports', switchTypes: 'peripheral.switchType', keyboardSizes: 'peripheral.size',
  wireless: 'peripheral.wireless', hotswap: 'peripheral.hotswap', dpiMin: 'peripheral.dpi', weightMaxG: 'peripheral.weightG',
  category: 'category', systemTypes: 'systemType', brands: 'brand', mpn: 'mpn', os: 'os',
  cpuModel: 'cpu.model', gpuModel: 'gpu.model', cpuBrands: 'cpu.brand', gpuBrands: 'gpu.brand',
  cpuFamilies: 'cpu.family', cpuSockets: 'cpu.socket', coresMin: 'cpu.cores', threadsMin: 'cpu.threads',
  cpuGenMin: 'cpu.gen', cpuGenMax: 'cpu.gen', cpuTierMin: 'cpu.tier', gpuTierMin: 'gpu.tier',
  gpuSeries: 'gpu.series', vramMinGB: 'gpu.vramGB', vramMaxGB: 'gpu.vramGB',
  ramMinGB: 'memory.totalGB', ramMaxGB: 'memory.totalGB', ramSpeedMin: 'memory.speedMTs',
  ramTypes: 'memory.type', memoryTypes: 'memory.type', memoryFormFactors: 'memory.formFactor',
  memoryTotalMinGB: 'memory.totalGB', memoryTotalMaxGB: 'memory.totalGB', moduleCount: 'memory.modules',
  memorySpeedMin: 'memory.speedMTs', casMax: 'memory.cas', requireRegistered: 'memory.registered',
  requireEcc: 'memory.ecc', ecc: 'memory.ecc', storageMinGB: 'storage', storageMaxGB: 'storage',
  requireSSD: 'storage', requireNVMe: 'storage', requireHDD: 'storage', driveCountMin: 'storage',
  capacityMinGB: 'storage.capacityGB', capacityMaxGB: 'storage.capacityGB',
};

function hasStructuredEvidence(l: Listing, q: SearchQuery): boolean {
  for (const [key, path] of Object.entries(STRUCTURED_FIELDS)) {
    const requested: unknown = q[key as keyof SearchQuery];
    if (requested == null || (requested === false && !['wireless', 'hotswap', 'curved', 'rgb'].includes(key)) || requested === '' || (Array.isArray(requested) && !requested.length)) continue;
    if (key === 'mpn' && l.identifiers?.mpn) continue;
    const field = l.category === 'motherboard' && key === 'cpuSockets' ? 'motherboard.socket'
      : l.category === 'case_fan' && path.startsWith('cooler.') ? path.replace('cooler.', 'fan.') : path;
    if (l.provenance?.[field]?.source !== 'structured') return false;
  }
  if (q.resolutionMin && (l.provenance?.['display.width']?.source !== 'structured' ||
    l.provenance?.['display.height']?.source !== 'structured')) return false;
  return true;
}

/** Applies whatever facets a provider could NOT push down server-side. */
export function passesQuery(listing: Listing, query: SearchQuery): boolean {
  if (!passCommon(listing, query)) return false;
  if (query.specMode === 'strict' && !hasStructuredEvidence(listing, query)) return false;
  if (query.resolutionMin) {
    const requested = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(query.resolutionMin);
    const display = listing.specs.display;
    if (!requested || (display?.width ?? 0) < Number(requested[1]) || (display?.height ?? 0) < Number(requested[2])) return false;
  }
  return query.mode === 'pc' ? passPc(listing, query) : passPart(listing, query);
}

export function filterListings(listings: Listing[], query: SearchQuery): Listing[] {
  return listings.filter((l) => passesQuery(l, query));
}
