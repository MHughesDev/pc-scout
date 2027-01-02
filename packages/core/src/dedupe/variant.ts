import type { Listing } from '../types/listing.js';

// Only explicit evidence. A missing dimension on one side must not bridge
// incompatible board layouts, densities or drive configurations.
const fields = [
  'memory.moduleMpn', 'memory.saleUnit', 'memory.saleUnits', 'memory.densityGbit',
  'memory.deviceWidth', 'memory.pins', 'memory.heightMm', 'memory.rgb', 'memory.heatSpreader',
  'cpu.socket', 'cpu.cores', 'cpu.igpu', 'motherboard.socket', 'motherboard.chipset', 'motherboard.wifi',
  'gpu.lengthMm', 'gpu.heightMm', 'gpu.thicknessMm', 'gpu.slots', 'gpu.busBits', 'gpu.lowProfile',
  'gpu.connectors6Pin', 'gpu.connectors8Pin', 'gpu.connectors12v2x6', 'gpu.connectors12vhpwr',
  'storage.binaryGiB', 'storage.logicalSectorBytes', 'storage.physicalSectorBytes', 'storage.powerW',
  'optical_drive.readMedia', 'optical_drive.writeMedia', 'optical_drive.powerW',
  'external_storage.bridge', 'external_storage.internalProtocol', 'external_storage.bay',
  'external_storage.enclosureOnly', 'external_storage.powerW',
  'storage.interface', 'storage.m2Key', 'storage.nand', 'storage.heatsink', 'storage.tbw',
  ...['display','kvm','docking_station','cables_adapters'].flatMap(group =>
    ['direction','altMode','videoSupported'].map(field => group+'.'+field)),
  'psu.formFactor', 'psu.atxVersion', 'psu.modularity', 'psu.lengthMm',
];

// Preserve the original order of the fields above for existing products.
// Other retained hardware evidence also distinguishes variants. Exclude
// mutable observations and values already compared by the scalar signature.
const represented = new Set([
  ...fields, 'memory.totalGB', 'memory.modules', 'memory.moduleGB', 'memory.type',
  'memory.formFactor', 'memory.speedMTs', 'memory.cas', 'memory.timings', 'memory.voltageV',
  'memory.profile', 'memory.xmp', 'memory.expo', 'memory.xmpVersion', 'memory.expoVersion',
  'memory.ecc', 'memory.onDieEcc', 'memory.registered', 'memory.rank',
  'motherboard.model', 'motherboard.revision', 'gpu.vramType', 'storage.formFactor',
  'storage.protocol', 'fan.packCount', 'other.packCount',
]);
const mutable = new Set(['motherboard.biosVersion', 'motherboard.freeMemorySlots',
  'motherboard.freeM2Slots', 'motherboard.freeSataPorts', 'motherboard.freePcieX16Slots']);

type Subject = Pick<Listing, 'title' | 'specs' | 'flags' | 'isLot' | 'lotSize'>;

export function variantEvidence(l: Subject) {
  const spec = l.specs;
  const a = spec.kind === 'part' ? spec.attributes : undefined;
  const title = l.title.slice(0, 1000);
  let veto: string | undefined;
  if (l.isLot || (l.lotSize !== undefined && l.lotSize !== 1) ||
      l.flags.some(flag => flag === 'bundle' || flag === 'lot')) veto = 'mixed_offer';
  else if (/\b(?:empty (?:retail )?(?:box|packaging)|(?:box|packaging|manual|bracket|backplate|heatsink|cooler|fan|cable) only|(?:card|gpu|cpu|drive|memory) not included)\b/i.test(title) ||
      (spec.kind === 'part' && ['memory', 'gpu', 'cpu', 'storage', 'motherboard'].includes(spec.category ?? '') &&
        /\b(?:cover|case|heatsink|bracket|replacement fans?|backplate|cable|adapter) for\b/i.test(title))) {
    veto = 'accessory_or_exclusion';
  } else if (spec.kind === 'part' && spec.attributeConflicts?.length) veto = 'variant_conflict';

  const details = fields.flatMap(path => a?.[path] === undefined ? [] : [[path, a[path]]]);
  if (a) for (const path of Object.keys(a).sort()) {
    const value = a[path];
    if (value !== undefined && !path.startsWith('product.') && !represented.has(path) && !mutable.has(path)) {
      details.push([path, value]);
    }
  }
  const finish = [...new Set(title.toLowerCase().replace(/\bgrey\b/g, 'gray')
    .match(/\b(?:black|white|silver|gray|pink|red|blue)\b/g))].sort().join(' ');
  if (finish) details.push(['finish', finish]);
  return { veto, signature: details.length ? JSON.stringify(details) : undefined };
}
