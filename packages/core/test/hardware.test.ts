import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeListing, passesQuery, extractPcSpecs, parseCondition } from '../src/index.js';
import type { RawListing, SearchQuery } from '../src/index.js';

const memory = (title: string, patch: Partial<RawListing> = {}) => normalizeListing({
  title, category: 'memory', price: 199, url: 'https://store.example/item', externalId: 'kit', ...patch,
}, { kind: 'part', provider: { id: 'test', name: 'Test', tier: 'T1' } })!;

test('kit layout is required and unknown hardware cannot bypass constraints', () => {
  const kit = memory('32GB (2x16GB) DDR5-4800 UDIMM CL40 Non-ECC');
  assert.deepEqual(kit.specs.memory, {
    modules: 2, moduleGB: 16, totalGB: 32, type: 'DDR5', speedMTs: 4800, formFactor: 'UDIMM',
    cas: 40, ecc: false, registered: false,
  });
  if (kit.specs.kind === 'part') assert.equal(kit.specs.mpn, undefined);
  const query: SearchQuery = { mode: 'part', category: 'memory', moduleCount: 2, memoryTypes: ['DDR5'],
    memoryTotalMinGB: 32, memoryTotalMaxGB: 32, memorySpeedMin: 4800, casMax: 40 };
  assert.ok(passesQuery(kit, query));
  assert.ok(!passesQuery(kit, { ...query, moduleCount: 4 }));
  assert.ok(!passesQuery(kit, { ...query, requireEcc: true }));
  assert.ok(!passesQuery(memory('Random parts'), query));
  assert.ok(!passesQuery(memory('DDR4 2x16GB'), { mode: 'part', q: 'DDR5 2x16GB' }));
  assert.equal(memory('DDR5 16GB x 2 RAM').specs.memory?.totalGB, 32);
  assert.equal(memory('4 × 8 GB DDR4').specs.memory?.modules, 4);
  assert.ok(!passesQuery(memory('mystery GPU', { category: 'gpu' }), { mode: 'part', vramMinGB: 16 }));
});

test('strict RAM filters require the corresponding structured attributes', () => {
  const q: SearchQuery = { mode: 'part', category: 'memory', memoryTotalMinGB: 32, specMode: 'strict' };
  assert.ok(!passesQuery(memory('DDR5 2x16GB'), q));
  const corrected = memory('DDR4 2x8GB', { structured: { capacity: '32GB', type: 'DDR5', speed: 5600 } });
  assert.equal(corrected.specs.memory?.modules, undefined);
  assert.ok(passesQuery(corrected, { ...q, memoryTypes: ['DDR5'], memorySpeedMin: 5600 }));
  assert.ok(!passesQuery(corrected, { ...q, moduleCount: 2 }));
});

test('separate RAM, VRAM, CAS and adjacent drive capacities in real title patterns', () => {
  const { specs } = extractPcSpecs({ title: 'Gaming PC i7-9700K RTX 2070 Super 32GB DDR4 1TB NVMe + 2TB HDD 750W Gold' });
  assert.equal(specs.memory?.totalGB, 32);
  assert.equal(specs.gpu?.vramGB, 8);
  assert.deepEqual(specs.storage?.map(d => [d.capacityGB, d.media]), [[1000, 'nvme'], [2000, 'hdd']]);
  assert.equal(specs.storageTotalGB, 3000);
  const second = extractPcSpecs({ title: 'RTX 4070 12GB GDDR6X 64GB DDR5 CL32 2x512GB NVMe' });
  assert.equal(second.specs.memory?.totalGB, 64);
  assert.equal(second.specs.memory?.modules, undefined);
  assert.equal(second.specs.gpu?.vramGB, 12);
  assert.equal(second.specs.storageTotalGB, 1024);
  assert.equal(extractPcSpecs({ title: 'DDR5 CL32' }).specs.memory?.totalGB, undefined);
  assert.equal(extractPcSpecs({ title: 'DDR5', structured: { ram: '64GB' } }).specs.memory?.totalGB, 64);
});

test('price bounds use the requested currency and exclude unknown shipping when required', () => {
  const kit = memory('32GB DDR5', { shippingCost: 20 });
  assert.ok(passesQuery(kit, { mode: 'part', priceMax: 200 }));
  assert.ok(!passesQuery(kit, { mode: 'part', priceMax: 200, includeShippingInPrice: true }));
  assert.ok(!passesQuery(kit, { mode: 'part', priceMax: 200, currency: 'CAD' }));
  assert.ok(!passesQuery(memory('DDR5'), { mode: 'part', maxShipping: 20 }));
  assert.ok(!passesQuery(memory('DDR5'), { mode: 'part', includeShippingInPrice: true, priceMax: 300 }));
});

test('require affirmative evidence of stock, condition, delivery and auction windows', () => {
  const q: SearchQuery = { mode: 'part' };
  assert.ok(!passesQuery(memory('DDR5', { quantity: 0 }), q));
  assert.ok(!passesQuery(memory('DDR5'), { ...q, conditions: ['used_good'] }));
  assert.equal(parseCondition('Manufacturer refurbished'), 'refurb_manufacturer');
  assert.ok(!passesQuery(memory('Used DDR5'), { ...q, conditions: ['new'], conditionGroups: ['new', 'used'] }));
  assert.ok(!passesQuery(memory('DDR5'), { ...q, shipsTo: 'US' }));
  assert.ok(!passesQuery(memory('DDR5'), { ...q, endingWithinHours: 1 }));
  const auction = memory('DDR5', { listingType: 'auction', endsAt: Date.now() + 900_000 });
  assert.ok(passesQuery(auction, { ...q, endingWithinHours: 1 }));
  assert.ok(!passesQuery(memory('DDR5', { listingType: 'auction', endsAt: Date.now() - 1000 }), q));
});
