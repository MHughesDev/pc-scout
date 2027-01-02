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

test('a partial, failed or unrecognized verification report cannot pass', async () => {
  const { testSummary } = await import('../../../scripts/rehearse-release.mjs');
  for (const prefix of ['#', 'ℹ']) {
    const good = ['tests 5', 'pass 5', 'fail 0', 'cancelled 0', 'skipped 0', 'todo 0']
      .map(line => prefix + ' ' + line).join('\n');
    assert.equal(testSummary(good).pass, 5);
    for (const bad of ['', good + '\n' + good, good.replace('fail 0', 'fail 1'), good.replace('pass 5', 'pass 4')]) {
      assert.throws(() => testSummary(bad));
    }
  }
});

test('each synthetic journey requires two widths, exact IDs at four stages and a complete age transition', async () => {
  const { journeySummary } = await import('../../../scripts/rehearse-release.mjs');
  const good = { synthetic: true, runs: [390, 1280].flatMap(width =>
    ['ddr5', 'gaming', 'auction', 'closing'].map(scenario => ({
      width, scenario, synthetic: true, firstMs: 2, finalMs: 3, renderedMs: 4, groups: 1, retained: 2,
      staleAfter15m: 2, endedAfter15m: 0, manualAlerts: 0, unknownShipping: ['private'], incompleteCosts: ['private'],
      evidence: Object.fromEntries(['engine', 'stream', 'visible', 'retained']
        .map(stage => [stage, { missing: [], unexpected: [] }])),
    }))) };
  const summary = journeySummary(good);
  assert.equal(summary.runs.length, 8);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
  assert.throws(() => journeySummary({ ...good, synthetic: false }));
  assert.throws(() => journeySummary({ ...good, runs: good.runs.slice(1) }));
  assert.throws(() => journeySummary({ ...good, runs: [...good.runs, good.runs[0]] }));
  assert.throws(() => journeySummary({ ...good, runs: good.runs.map(r => ({ ...r, endedAfter15m: 1 })) }));
  good.runs[0]!.evidence.visible!.missing = ['unexpected'];
  assert.throws(() => journeySummary(good));
});
