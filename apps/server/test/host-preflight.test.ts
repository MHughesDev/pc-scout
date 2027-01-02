import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve, join } from 'node:path';
import { profile } from '../src/host/preflight.js';

const root = resolve('private');
const publication = { family: 'publication', channels: ['weekly'], grants: ['weekly'], root, reserveBytes: 1024 };
const saved = { family: 'saved', channels: ['schedules'], grants: ['schedules'], root, reserveBytes: 1024, database: join(root, 'ledger') };
const live = { PC_SCOUT_SCHEDULED: '1', PC_SCOUT_MODE: 'live' };
test('profiles limit channels, grants and environment without implicitly enabling workers', () => {
  assert.equal(profile(publication, {}), publication);
  assert.equal(profile(saved, live), saved);
  for (const bad of [{ channels: ['weekly', 'weekly'] }, { channels: ['*'] }, { channels: ['weekly,storage'] },
    { grants: [] }, { reserveBytes: 0 }, { database: 'typo' }, { root: '../dir' }]) {
    assert.throws(() => profile({ ...publication, ...bad }, {}));
  }
  assert.throws(() => profile(saved, {}), /disabled/);
  assert.throws(() => profile(saved, { ...live, PC_SCOUT_SOURCE_PER_HOUR: '0' }), /limits/);
  assert.throws(() => profile(publication, { PC_SCOUT_CATALOG_AUTO: '1' }), /automation/);
  assert.throws(() => profile(publication, live), /conflicting/);
  assert.throws(() => profile({ ...saved, witness: saved.database }, live));
});
