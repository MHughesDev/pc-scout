import { PART_CATEGORIES, PART_CATEGORY_LABELS, hardwareFields, type AttributeKey, type ComponentPage,
  type ComponentReference, type PartCategory, type ReferenceSource } from '@pc-scout/core';
import type { FastifyInstance } from 'fastify';
import { releases, sources, loadReferences } from './snapshot.js';
import { registerPci } from './pci-routes.js';
import { registerUsb } from './usb-routes.js';
import { dmiRoutes } from './dmi/routes.js';

const groups = [...new Set(sources.flatMap(source => releases[source].groups))];
const evidence = ['populated', 'cited', 'verified', 'empty'] as const;
type Query = { q?: string; source?: ReferenceSource; group?: string; evidence?: typeof evidence[number]; offset?: number };
const words = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[-_/]/g, ' ');
const categoryOf = (group: string) => group === 'ram' ? 'memory' : PART_CATEGORIES.find(c => c === group);

// Measure corresponding evidence only. No type conversion, inferred field,
// product merge, compatibility verdict or expansion into the inventory.
const crosswalk: Record<string, Record<string, AttributeKey>> = {
  cpu: { socket: 'cpu.socket', cores: 'cpu.cores', threads: 'cpu.threads', base_clock_ghz: 'cpu.baseClockGHz',
    boost_clock_ghz: 'cpu.boostClockGHz', boost_ghz: 'cpu.boostClockGHz', l3_cache_mb: 'cpu.l3MB', ram_type: 'cpu.memoryType' },
  gpu: { memory_gb: 'gpu.vramGB', vram_gb: 'gpu.vramGB', memory_type: 'gpu.vramType', memory_bus_bit: 'gpu.busBits',
    boost_clock_mhz: 'gpu.boostMHz', length_mm: 'gpu.lengthMm', tgp_w: 'gpu.boardPowerW', tdp_w: 'gpu.tdp' },
  motherboard: { socket: 'motherboard.socket', chipset: 'motherboard.chipset', form_factor: 'motherboard.formFactor',
    ram_type: 'motherboard.memoryType', ram_slots: 'motherboard.memorySlots', ram_max_gb: 'motherboard.maxMemoryGB',
    m2_slots: 'motherboard.m2Slots', pcie_gen: 'motherboard.pcieGen' },
  ram: { ram_type: 'memory.type', capacity_gb: 'memory.totalGB', speed_mtps: 'memory.speedMTs', cas_latency: 'memory.cas' },
  storage: { capacity_gb: 'storage.capacityGB', form_factor: 'storage.formFactor', interface: 'storage.interface' },
  psu: { wattage_w: 'psu.watts', efficiency: 'psu.efficiency', modular: 'psu.modularity', form_factor: 'psu.formFactor' },
  case: { supports_form_factors: 'case.motherboardFormFactor', max_gpu_length_mm: 'case.maxGpuMm',
    max_cpu_cooler_mm: 'case.maxCoolerMm' },
  monitor: { size_inch: 'display.sizeInches', refresh_hz: 'display.refreshHz', panel_type: 'display.panel' },
};
function hardware(category: PartCategory, group: string, counts: Map<string, number>) {
  const columns = Object.entries(crosswalk[group] ?? {});
  return Object.entries(hardwareFields(category)).map(([key, { label }]) => {
    const from = columns.find(([field, target]) => key === target && counts.has(field))?.[0];
    return { key, label, from, present: from ? counts.get(from)! : 0 };
  });
}

export function componentBook(rows = loadReferences()) {
  const coverage = sources.flatMap(source => releases[source].groups.map(group => {
    const counts = new Map<string, number>();
    let cells = 0, populated = 0, cited = 0, verified = 0, records = 0;
    for (const r of rows) {
      if (r.source !== source || r.group !== group) continue;
      records++;
      if (r.citations.length) cited++;
      if (r.publisherVerified) verified++;
      if (Object.keys(r.fields).length) populated++;
      for (const key of Object.keys(r.fields)) {
        cells++;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    const category = categoryOf(group);
    const fields = [...counts].map(([key, present]) => ({ key, present })).sort((a,b) => a.key.localeCompare(b.key));
    return { source, group, rows: records, populated, cited, cells, publisherVerified: source === 'techapi' ? verified : null,
      fields, hardware: category ? hardware(category, group, counts) : [] };
  }));
  const categories = PART_CATEGORIES.map(category => {
    const count = (source: ReferenceSource) => coverage.find(c => c.source === source && categoryOf(c.group) === category)?.rows ?? 0;
    return { category, label: PART_CATEGORY_LABELS[category], fields: Object.keys(hardwareFields(category)).length,
      techapi: count('techapi'), techfuel: count('techfuel') };
  });
  const index = rows.map(r => words([r.name, r.id, r.base, r.maker, ...Object.values(r.fields)].join(' ')));
  return (query: Query): ComponentPage => {
    const items: ComponentReference[] = [];
    const terms = words(query.q ?? '').split(/\s+/).filter(Boolean);
    const offset = query.offset ?? 0;
    let total = 0;
    for (const [i, r] of rows.entries()) {
      if ((query.source && query.source !== r.source) || (query.group && query.group !== r.group) ||
          (query.evidence === 'verified' && !r.publisherVerified) || (query.evidence === 'cited' && !r.citations.length) ||
          (query.evidence === 'populated' && !Object.keys(r.fields).length) ||
          (query.evidence === 'empty' && Object.keys(r.fields).length) || !terms.every(term => index[i]!.includes(term))) continue;
      if (total++ >= offset && items.length < 15) items.push(r);
    }
    return { releases, categories, coverage, total, offset, items };
  };
}

export function registerComponents(app: FastifyInstance) {
  registerPci(app);
  registerUsb(app);
  dmiRoutes(app);
  let book: ReturnType<typeof componentBook> | undefined;
  app.get<{ Querystring: Query }>('/api/component-specifications', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 100 }, offset: { type: 'integer', minimum: 0, maximum: 100_000 },
      group: { type: 'string', enum: groups }, source: { type: 'string', enum: sources },
      evidence: { type: 'string', enum: evidence },
    } } },
  }, async (request, reply) => {
    try { book ??= componentBook(); }
    catch { return reply.code(503).send({ error: 'Component release unavailable' }); }
    return book(request.query);
  });
}
