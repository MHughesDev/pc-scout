import { lookupUsbId, type UsbName, type UsbPage, type UsbReference } from '@pc-scout/core';
import type { FastifyInstance } from 'fastify';
import { loadUsb, usbRelease } from './usb-snapshot.js';

type Query = { id?: string; q?: string; kind?: UsbName['kind']; offset?: number };
const fold = (text: string) => text.normalize('NFKC').toLowerCase();

function usbBook() {
  const index = loadUsb();
  const coverage: UsbPage['coverage'] = {
    keys: index.records.size, matched: 0, unknown: 0, ambiguous: 0, malformed: 0, kinds: { vendor: 0, device: 0 },
  };
  const names = new Map<string, { row: UsbReference; text: string }>();
  for (const id of index.records.keys()) {
    const result = lookupUsbId(index, id);
    coverage[result.status]++;
    if (result.status !== 'matched') continue;
    const { entry } = result;
    const vendor = entry.kind === 'device' ? index.records.get(id.slice(0, 4))! : undefined;
    const text = fold([entry.name, vendor?.name].join(' '));
    const review = /\b(?:wrong id|invalid|unknown|reserved|counterfeit|fake|unregistered|unassigned|bogus)\b/i.test(text);
    coverage.kinds[entry.kind]++;
    names.set(id, { row: { ...entry, vendor, review }, text });
  }
  return ({ id, q, kind, offset = 0 }: Query): UsbPage => {
    const common = { namespace: index.namespace, release: usbRelease, coverage, offset };
    if (id !== undefined) {
      const result = lookupUsbId(index, id);
      const items = result.status === 'matched' ? [names.get(result.entry.id)!.row] : [];
      return { ...common, items, status: result.status, total: items.length };
    }
    const terms = fold(q ?? '').split(/\s+/).filter(Boolean);
    const items: UsbReference[] = [];
    let total = 0;
    for (const { row, text } of names.values()) {
      if (kind && row.kind !== kind || !terms.every(term => text.includes(term))) continue;
      if (total++ >= offset && items.length < 20) items.push(row);
    }
    return { ...common, items, status: 'search', total };
  };
}

export function registerUsb(app: FastifyInstance) {
  let book: ReturnType<typeof usbBook> | undefined;
  app.get<{ Querystring: Query }>('/api/specifications/usb', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 96 }, id: { type: 'string', maxLength: 48 },
      kind: { type: 'string', enum: ['vendor', 'device'] }, offset: { type: 'integer', minimum: 0, maximum: 100000 },
    } } },
  }, async (request, reply) => {
    const { id, q, kind, offset } = request.query;
    if (id !== undefined && (q !== undefined || kind || offset)) {
      return reply.code(400).send({ error: 'Supply a single exact USB ID or search by name' });
    }
    try { book ??= usbBook(); }
    catch { return reply.code(503).send({ error: 'USB reference unavailable' }); }
    return book(request.query);
  });
}
