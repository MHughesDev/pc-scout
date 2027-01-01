// Offline cross-check. Call the production handlers in-process, with no
// server socket, configured download directory, scheduled jobs or vendor I/O.
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { defaultRegistry } from '@pc-scout/providers';
import { registerMarket } from '../src/market/index.ts';
import { registerHddIndex } from '../src/market/hddhunt/routes.ts';
import { registerEnergy } from '../src/energy/routes.ts';
import { registerStorageModels } from '../src/storage-models/routes.ts';
import { registerComponents } from '../src/components/routes.ts';
import { registerInventory } from '../src/inventory/routes.ts';
import { Ledger } from '../src/inventory/ledger.ts';
import { referenceRows } from '../../web/src/lib/edition-report.ts';

delete process.env.PC_SCOUT_BLENDER_DB;
const app = Fastify();
const ledger = new Ledger(':memory:', new Set());
try {
  registerMarket(app, null);
  registerHddIndex(app);
  registerEnergy(app);
  registerComponents(app);
  registerStorageModels(app);
  registerInventory(app, ledger, null);
  await app.ready();
  const numbers = {};
  async function read(url) {
    const response = await app.inject({ method: 'GET', url });
    if (response.statusCode !== 200) throw Error('Missing edition ' + url);
    const value = response.json();
    const key = url.split('?')[0];
    const coverage = value.coverage ?? value;
    numbers[key] = Object.fromEntries(Object.entries(coverage).filter(([,v]) => typeof v === 'number'));
    if (key === '/api/market/histories') {
      const totals = ['raw', 'observations', 'groups', 'discovery', 'conflicts', 'missingMethod', 'duplicates'];
      assert.equal(new Set(coverage.map(s => s.category)).size, coverage.length);
      for (const field of totals) {
        assert.equal(value[field], coverage.reduce((n,s) => n + s[field], 0), 'History ' + field);
      }
      for (const s of coverage) {
        assert.equal(s.raw, s.observations + s.discovery + s.conflicts + s.missingMethod + s.duplicates);
      }
      assert.equal(value.total, value.observations);
      assert.equal(value.dates[0], value.date);
      assert.ok(value.overlap.possible <= value.observations);
      assert.ok(value.overlap.dates.every(d => value.dates.includes(d)));
      numbers[key] = { ...Object.fromEntries(totals.map(field => [field, value[field]])),
        categories: coverage.length, dates: value.dates.length, from: value.dates.at(-1), through: value.date,
        overlap: value.overlap, byCategory: Object.fromEntries(coverage.map(s => [s.category, s.observations])) };
    } else if (Array.isArray(coverage)) {
      numbers[key] = { groups: coverage.length, references: value.total,
        populated: coverage.reduce((n,r) => n + r.populated, 0),
        cells: coverage.reduce((n,r) => n + r.cells, 0),
        potential: coverage.reduce((n,r) => n + r.fields.length * r.rows, 0) };
    }
    if (value.publications) {
      numbers[key].us = value.publications.reduce((n,r) => n + r.us, 0);
      numbers[key].cells = value.publications.reduce((n,r) => n + r.cells, 0);
      numbers[key].potential = value.publications.reduce((n,r) => n + r.columns * r.records, 0);
    }
    if (coverage.closes) numbers[key].closes = coverage.closes;
    if (value.identifiers) numbers[key].itemKeys = Object.fromEntries(Object.entries(value.identifiers)
      .filter(([,v]) => typeof v === 'number'));
    return value;
  }
  const editions = await referenceRows(read);
  const health = await read('/api/collection/health');
  assert.deepEqual([health.products,health.listings,health.observations,health.lifecycle.verified_active],[0,0,0,0]);
  const providers = defaultRegistry.all().map(p => p.definition.id);
  assert.equal(providers.length, new Set(providers).size);
  console.log(JSON.stringify({ registered: providers.length, cleanInventory: {
    canonical: health.products, listings: health.listings, verified: health.lifecycle.verified_active,
    retained: health.observations }, editions, numbers },null,2));
  assert.deepEqual(editions.missing, []);
  const drive = numbers['/api/storage-models'];
  assert.equal(drive.raw, drive.duplicates + drive.excluded + drive.evidence + drive.conflictRows);
  const regional = numbers['/api/market/regional'];
  assert.equal(regional.sourceRows, regional.regionalObservations + regional.duplicates);
  const display = numbers['/api/display-models'];
  assert.ok(display.codes <= display.groups && display.groups <= display.evidence && display.evidence <= display.raw);
  assert.ok(display.resolution <= display.evidence && display.diagonal <= display.evidence);
  const storage = numbers['/api/market/storage'];
  assert.equal(storage.count, storage.observations + storage.duplicates + storage.inconsistent + storage.ambiguous);
  assert.ok(storage.itemKeys.distinct <= storage.itemKeys.identified && storage.itemKeys.identified <= storage.itemKeys.matched);
  for (const source of ['pci','usb']) {
    const c = numbers['/api/specifications/' + source];
    assert.equal(c.keys, c.matched + c.unknown + c.ambiguous + c.malformed);
  }
} finally {
  await app.close();
  ledger.close();
}
