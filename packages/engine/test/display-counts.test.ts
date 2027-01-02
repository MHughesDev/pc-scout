import assert from 'node:assert/strict';
import test from 'node:test';
import type { Listing, ListingGroup, ProviderRunStatus } from '@pc-scout/core';
import { measureDisplay } from '../src/display-counts.js';

test('partial snapshots keep normalized repeats, hidden alternatives, limits and zero matches separate', () => {
  const item = (id: string, provider: string) => ({ id, provider: { id: provider } }) as Listing;
  const a = item('one:a', 'one'), b = item('two:b', 'two'), c = item('two:c', 'two');
  const statuses = new Map([['one', { fetched: 2, kept: 1, quality: {}, truncated: true } as ProviderRunStatus],
    ['two', { fetched: 2, kept: 2, quality: {} } as ProviderRunStatus]]);
  measureDisplay(statuses, [a, b, c], [{ primary: a, sources: [b, a] } as ListingGroup]);
  assert.deepEqual(statuses.get('one')!.display, { unique: 1, duplicateIds: 1, visible: 1, grouped: 0, omitted: 0 });
  assert.deepEqual(statuses.get('two')!.display, { unique: 2, duplicateIds: 0, visible: 0, grouped: 1, omitted: 1 });
  for (const status of statuses.values()) status.kept = 0;
  measureDisplay(statuses, [a, b, c], []);
  assert.deepEqual(statuses.get('two')!.display, { unique: 2, duplicateIds: 0, visible: 0, grouped: 0, omitted: 0 });
});
