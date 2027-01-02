import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectSlot, type BoardSlots, type CardPlacement } from '../src/compatibility/slots.js';

const proof = { source: 'https://maker.example/board', verifiedMs: 1, license: 'fixture', confidence: 1 };
const board: BoardSlots = {
  board: 'Board-1', revision: 'A', cpu: 'CPU-1', proof,
  slots: [
    { id: 'A', position: 1, connector: 16, electrical: 16, generation: 5, laneGroups: ['CPU-0'], disables: [] },
    { id: 'B', position: 3, connector: 16, electrical: 4, generation: 4, laneGroups: ['CPU-1'], disables: [] },
  ], occupied: [],
};
const gpu: CardPlacement = { id: 'one', slot: 'A', part: 'GPU-1', scope: 'board', category: 'gpu',
  connector: 16, lanes: 16, generation: 4, positions: 2, proof };

test('CPU-specific full-link checks separate physical width from wiring and card from chip', () => {
  assert.deepEqual(inspectSlot(board, board, { ...gpu, slot: 'B' }).checks.map(c => c.status),
    ['compatible','incompatible','compatible']);
  assert.equal(inspectSlot(board, { ...board, cpu: 'CPU-2' }, gpu).slot, undefined);
  assert.equal(inspectSlot(board, board, { ...gpu, scope: 'chip' }).slot, undefined);
  assert.equal(inspectSlot(board, board, { ...gpu, proof: { ...proof, conflict: true } }).slot, undefined);
});

import { assessSlots } from '../src/compatibility/slots.js';
const second: CardPlacement = { ...gpu, id: 'two', slot: 'B', lanes: 4 };
test('multi-card layouts reject overlapped positions, occupied lanes and M.2 disabling SATA', () => {
  const cards = [gpu, second];
  assert.equal(assessSlots(board, board, cards).status, 'compatible');
  assert.equal(assessSlots(board, board, [{ ...gpu, positions: 3 }, second]).status, 'incompatible');
  const occupied = { id: 'drive', resources: ['lane:CPU-0'], disables: ['port:SATA1'] };
  const existing = { id: 'ssd', resources: ['port:SATA1'], disables: [] };
  const blocked = assessSlots({ ...board, occupied: [occupied, existing] }, board, cards);
  assert.equal(blocked.status, 'incompatible');
  assert.deepEqual(new Set(blocked.checks.filter(c => c.status === 'incompatible').map(c => c.resource)),
    new Set(['port:SATA1','lane:CPU-0']));
  assert.throws(() => assessSlots(board, board, [gpu, gpu]), /IDs/);
});

test('bifurcation, controller mode and exact NIC media remain coupled', () => {
  const split = { ...board, slots: [{ ...board.slots[0]!, split: [8,8] }] } as BoardSlots;
  const controller: CardPlacement = { ...gpu, split: [8,8], category: 'controller_card',
    controller: { required: 'IT', selected: 'IT' } };
  assert.equal(assessSlots(split, split, [controller]).status, 'compatible');
  assert.equal(assessSlots(split, split, [{ ...controller, split: [4,4,4,4] }]).status, 'incompatible');
  assert.equal(assessSlots(split, split, [{ ...controller, controller: undefined }]).status, 'unknown');
  assert.equal(assessSlots(split, split, [{ ...controller, controller: { required: 'IT', selected: 'IR' } }]).status, 'incompatible');
  const network = { required: '10G-SR', available: '10G-SR', requiresTransceiver: true };
  const nic: CardPlacement = { ...second, category: 'networking', network };
  assert.equal(assessSlots(board, board, [nic]).status, 'unknown');
  for (const transceiver of ['10G-SR','10G-LR']) {
    assert.equal(assessSlots(board, board, [{ ...nic, network: { ...network, transceiver } }]).status,
      transceiver === '10G-SR' ? 'compatible' : 'incompatible');
  }
});

test('explain disabled unused resources and never commit a partial layout', () => {
  const slot = { ...board.slots[0]!, disables: ['port:SATA1'] };
  const plan = { ...board, slots: [slot] };
  const result = assessSlots(plan, board, [gpu]);
  assert.equal(result.resources.find(r => r.resource === 'slot:A')?.allocatedTo, gpu.id);
  assert.equal(result.blocked, 1);
  assert.deepEqual(result.resources.find(r => r.resource === 'port:SATA1')?.blockedBy, [gpu.id]);
  const missing = assessSlots(plan, board, [{ ...gpu, generation: undefined }]);
  assert.deepEqual(missing.unresolved, [{ id: 'one', resource: 'generation' }]);
  assert.ok(missing.resources.every(r => r.allocatedTo === null));
});
