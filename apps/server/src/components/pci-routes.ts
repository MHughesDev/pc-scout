import { lookupPciId, type PciIdsIndex, type PciName, type PciPage, type PciReference } from '@pc-scout/core';
import type { FastifyInstance } from 'fastify';
import { loadPci, pciRelease } from './pci-snapshot.js';

const kinds: PciName['kind'][] = ['vendor', 'device', 'subsystem', 'generic_subsystem'];
type Query = { id?: string; q?: string; kind?: PciName['kind']; offset?: number };
const fold = (text: string) => text.normalize('NFKC').toLowerCase();
const limit = 20;

// Keep parent rows in the response only for an exact, resolved match. The
// parent vendor for a subsystem can differ from the controller manufacturer.
function reference(index: PciIdsIndex, entry: PciName): PciReference {
  const [vendor, device, subvendor] = entry.id.split(':');
  const parent = (key?: string) => key ? index.records.get(key) ?? undefined : undefined;
  const result = {
    ...entry, vendor: entry.kind === 'device' || entry.kind === 'subsystem' ? parent(vendor) : undefined,
    controller: entry.kind === 'subsystem' ? parent(entry.id.slice(0, 9)) : undefined,
    subsystemVendor: parent(entry.kind === 'generic_subsystem' ? device : subvendor),
  };
  const review = [entry, result.vendor, result.controller, result.subsystemVendor].some(row =>
    row && /\b(?:wrong id|invalid|illegal|unregistered|unknown|duplicate|bad id|missing|bogus|reserved|temporary id)\b/i.test(row.name));
  return { ...result, review };
}

export function pciBook(index = loadPci()) {
  const coverage: PciPage['coverage'] = {
    keys: index.records.size, matched: 0, unknown: 0, ambiguous: 0, malformed: 0,
    kinds: { vendor: 0, device: 0, subsystem: 0, generic_subsystem: 0 },
  };
  const names: { entry: PciName; text: string }[] = [];
  for (const id of index.records.keys()) {
    const result = lookupPciId(index, id);
    coverage[result.status]++;
    if (result.status !== 'matched') continue;
    const { entry } = result;
    const { vendor, controller, subsystemVendor } = reference(index, entry);
    coverage.kinds[entry.kind]++;
    names.push({ entry, text: fold([entry.name, vendor?.name, controller?.name, subsystemVendor?.name].join(' ')) });
  }
  const { project, credit, committed, rawSha256 } = pciRelease;
  const release = { ...index.provenance, project, credit, committed, rawSha256 };
  return ({ id, q, kind, offset = 0 }: Query): PciPage => {
    const common = { namespace: 'PCI' as const, coverage, release, offset };
    if (id !== undefined) {
      const result = lookupPciId(index, id);
      const items = result.status === 'matched' ? [reference(index, result.entry)] : [];
      return { ...common, items, status: result.status, total: items.length };
    }
    const terms = fold(q ?? '').split(/\s+/).filter(Boolean);
    const items: PciReference[] = [];
    let total = 0;
    for (const { entry, text } of names) {
      if ((kind && kind !== entry.kind) || !terms.every(term => text.includes(term))) continue;
      if (total++ >= offset && items.length < limit) items.push(reference(index, entry));
    }
    return { ...common, items, status: 'search', total };
  };
}

export function registerPci(app: FastifyInstance) {
  let book: ReturnType<typeof pciBook> | undefined;
  app.get<{ Querystring: Query }>('/api/specifications/pci', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 96 }, id: { type: 'string', maxLength: 48 },
      kind: { type: 'string', enum: kinds }, offset: { type: 'integer', minimum: 0, maximum: 100000 },
    } } },
  }, async (request, reply) => {
    const { id, q, kind, offset } = request.query;
    if (id !== undefined && (q !== undefined || kind || offset)) {
      return reply.code(400).send({ error: 'Supply a single exact PCI ID or search by name' });
    }
    try { book ??= pciBook(); }
    catch { return reply.code(503).send({ error: 'PCI reference unavailable' }); }
    return book(request.query);
  });
}
