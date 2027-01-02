import { readEdition } from './edition.js';
import { registerDisplays } from './display-routes.js';
import { canonicalGtin, type EnergyPage } from '@pc-scout/core';
import type { FastifyInstance } from 'fastify';
import { ids, loadSnapshots, type Dataset } from './snapshot.js';

type Query = { dataset?: Dataset; q?: string; gtin?: string; us?: boolean; offset?: number };
const words = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x');

// One index for the entire release. A filtered result set must not conceal
// conflicting records in another publication or an unselected market.
export function referenceBook(releases = loadSnapshots()) {
  const aliases = new Map<string, number>();
  const codes = { distinct: 0, shared: 0, withCode: 0, multiple: 0, rejected: 0 };
  const tables = releases.map(({ source, fields, rows }) => {
    const counts = new Map<string, number>();
    let cells = 0, us = 0;
    const items = rows.map(row => {
      for (const key of Object.keys(row)) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        cells++;
      }
      const states = row.markets.split(',').some(m => m.trim() === 'United States');
      if (states) us++;
      const valid = new Set<string>();
      let rejected = 0;
      for (const value of row.upc?.split(';') ?? []) {
        const code = canonicalGtin(value);
        if (code) valid.add(code);
        else rejected++;
      }
      for (const code of valid) aliases.set(code, (aliases.get(code) ?? 0) + 1);
      if (valid.size) codes.withCode++;
      if (valid.size > 1) codes.multiple++;
      codes.rejected += rejected;
      const text = words([row.pd_id, row.brand_name, row.model_name, row.model_number, row.processor_name,
        row.processor_brand, row.type, row.display_type, row.panel_type, row.native_resolution_pixels,
        row.product_type, row.product_form_factor, row.storage_controller_model_number].join(' '));
      return { row, states, text, valid, rejected };
    });
    return { publication: { ...source, records: rows.length, us, cells, columns: fields.length },
      fields: fields.map(f => ({ ...f, dataset: source.id, populated: counts.get(f.key) ?? 0 })),
      items: items.sort((a, b) => a.row.pd_id.localeCompare(b.row.pd_id)) };
  });
  codes.distinct = aliases.size;
  for (const count of aliases.values()) if (count > 1) codes.shared++;
  const publications = tables.map(t => t.publication);
  return (query: Query): EnergyPage | undefined => {
    const gtin = query.gtin && canonicalGtin(query.gtin);
    if (query.gtin !== undefined && !gtin) return;
    const terms = words(query.q ?? '').split(/\s+/).filter(Boolean);
    const offset = query.offset ?? 0;
    const items: EnergyPage['items'] = [];
    let total = 0;
    const selected = tables.find(t => t.publication.id === query.dataset);
    for (const table of selected ? [selected] : tables) {
      for (const item of table.items) {
        if ((query.us && !item.states) || (gtin && !item.valid.has(gtin)) ||
            !terms.every(term => item.text.includes(term))) continue;
        if (total++ < offset || items.length >= 15) continue;
        items.push({ dataset: table.publication.id, row: item.row, valid: item.valid.size,
          shared: [...item.valid].filter(code => aliases.get(code)! > 1).length, rejected: item.rejected });
      }
    }
    return { publications, codes, fields: selected?.fields ?? tables.filter(t =>
      items.some(item => item.dataset === t.publication.id)).flatMap(t => t.fields), total, offset, items };
  };
}

export function registerEnergy(app: FastifyInstance, edition = process.env.PC_SCOUT_ENERGY_EDITION) {
  registerDisplays(app);
  let book: ReturnType<typeof referenceBook> | undefined;
  app.get<{ Querystring: Query }>('/api/specifications', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      dataset: { type: 'string', enum: ids }, q: { type: 'string', maxLength: 120 },
      gtin: { type: 'string', maxLength: 30 }, us: { type: 'boolean' },
      offset: { type: 'integer', minimum: 0, maximum: 70_000 },
    } } },
  }, async (request, reply) => {
    try { book ??= referenceBook(edition === undefined ? loadSnapshots() : readEdition(edition)); }
    catch { return reply.code(503).send({ error: 'Specification release unavailable' }); }
    const page = book(request.query);
    return page ?? reply.code(400).send({ error: 'Invalid GTIN' });
  });
}
