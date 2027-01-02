import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../../../scripts/release-manifest.mjs';

test('distribution classification denies unknown editions, expired rights and unreviewed files', () => {
  const path = 'apps/server/src/market/data/2026-W41.json';
  const reviewed = { localPreview: true, edition: '9da85f23a3f9847f5141842992456ae1d9aedae0',
    license: 'CC-BY-4.0', attribution: 'README.md', name: '2026-W41.json', sha256: 'a'.repeat(64) };
  const state = (change: object) => classify(path, { ...reviewed, ...change }, 500);
  assert.deepEqual(state({ expires: 501 }), ['permitted', 'reviewed_local_preview']);
  assert.deepEqual(state({ expires: 500 }), ['excluded', 'expired_permission']);
  assert.deepEqual(state({ expires: 'unknown' }), ['excluded', 'expired_permission']);
  assert.deepEqual(state({ localPreview: false }), ['excluded', 'restricted_edition']);
  assert.deepEqual(state({ edition: 'restricted' }), ['excluded', 'restricted_edition']);
  assert.deepEqual(state({ license: 'unknown' }), ['unknown', 'unknown_license']);
  assert.deepEqual(state({ attribution: '' }), ['excluded', 'missing_attribution']);
  assert.deepEqual(state({ name: '../secret' }), ['excluded', 'unverified_file']);
  assert.deepEqual(classify(path, undefined, 500), ['unknown', 'outside_allowlist']);
  for (const name of ['.env.local', 'inventory.sqlite-wal', '.pc-scout/db', 'credentials.json', 'token.txt',
    'backup.tar.gz', 'output.map', 'logs/app', 'tmp/clean', 'download.csv', 'exports/health.json']) {
    assert.ok(['private', 'excluded'].includes(classify(name, reviewed, 500)[0]));
  }
});
