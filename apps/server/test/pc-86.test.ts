import assert from 'node:assert/strict';
import test from 'node:test';
import { relationships, normalizeLabel, type Relationship } from '../src/inventory/makers/relationships.js';

const query = { label: 'Kingston FURY', day: '2026-12-31', category: 'memory' as const, mpn: 'KIT-01', region: 'US' };
const rename: Relationship = {
  id: 'example', version: 1, kind: 'rename', categories: ['memory'], label: '杉木', related: 'New Maker',
  source: 'https://example.org/archive', from: '2025-12-31', until: '2026-12-31',
};

test('maker hints require exact dates, category, region and directed label evidence', () => {
  assert.equal(relationships(query).edges[0]!.related, 'Kingston');
  assert.equal(relationships({ ...query, category: 'headset' }).edges.length, 0);
  assert.equal(relationships({ ...query, day: '2021-05-31' }).edges.length, 0);
  assert.equal(relationships({ ...query, label: 'Kingston' }).edges.length, 0);
  assert.throws(() => relationships({ ...query, day: '2026-02-30' }));
  const input = { ...query, label: '杉木' };
  const oem = { ...rename, version: 2, kind: 'oem' as const, region: 'US', mpn: 'KIT-01', related: 'Plant' };
  assert.equal(relationships(input, [rename, oem]).ambiguous, true);
  for (const changed of [{ region: 'CA' }, { mpn: 'KIT01' }, { day: '2027-01-01' }]) {
    assert.deepEqual(relationships({ ...input, ...changed }, [oem]).edges, []);
  }
  assert.throws(() => relationships(input, [{ ...oem, mpn: undefined }]));
  assert.throws(() => relationships(input, [{ ...oem, source: 'https://example.org/path?key=bad' }]));
  assert.throws(() => relationships(input, [rename, rename]));
  assert.equal(normalizeLabel('cafe\u0301'), normalizeLabel('café'));
  assert.notEqual(normalizeLabel('straße'), normalizeLabel('strasse'));
});
