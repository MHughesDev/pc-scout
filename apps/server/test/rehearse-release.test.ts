import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { artifacts, privateEnvironment, rehearse } from '../../../scripts/rehearse-release.mjs';

test('release staging strips live settings, credentials and a supplied database path', () => {
  const env = privateEnvironment('/isolated', {
    PC_SCOUT_MODE: 'live', PC_SCOUT_SCHEDULED: '1', PC_SCOUT_DB: '/original',
    NODE_OPTIONS: '--inspect', PC_SCOUT_ARCHIVE_WITNESS: '/original', PC_SCOUT_ACCESS_TOKEN: 'secret',
    EBAY_CLIENT_SECRET: 'secret', PC_SCOUT_MARKET_AUTO: '1',
  });
  assert.equal(env.PC_SCOUT_MODE, 'fixtures');
  assert.equal(env.PC_SCOUT_DB, ':memory:');
  assert.equal(env.HOME, '/isolated');
  assert.doesNotMatch(JSON.stringify(env), /original|secret|WITNESS|AUTO|SCHEDULED|NODE_OPTIONS/);
  const result = rehearse(['--db=/original']);
  assert.equal(result.ok, false);
  assert.equal(result.upgradeStarted, false);
});

test('missing, empty and non-file artifacts stop before starting an upgrade', t => {
  const dir = mkdtempSync(join(tmpdir(), 'release-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'lock');
  assert.throws(() => artifacts(dir, ['lock']), /missing_artifact/);
  writeFileSync(path, '');
  assert.throws(() => artifacts(dir, ['lock']), /missing_artifact/);
  assert.throws(() => artifacts(dir, ['.']), /missing_artifact/);
  writeFileSync(path, 'present');
  artifacts(dir, ['lock']);
});

test('synthetic private release upgrades a copy and rolls back without changing the original',
  { skip: process.platform === 'win32' }, async () => {
    const { recoveryTrial } = await import('../../../scripts/rehearse-release.mjs');
    const result = await recoveryTrial();
    assert.equal(result.rollback, 'passed');
    assert.ok(result.to > result.from && result.from === 9);
    assert.ok(result.restoredTables > 20);
    assert.equal(result.restoredOffers, 1);
    assert.equal(result.restoredObservations, 1);
    assert.equal(result.fileMode, '0600');
    assert.equal(result.sourceAndBackupUnchanged, true);
    assert.equal(result.missingGrantRejected, true);
  });
