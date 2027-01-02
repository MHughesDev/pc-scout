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
