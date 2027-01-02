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

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { checkPreview, inventory, preview } from '../../../scripts/release-manifest.mjs';

const posix = { skip: process.platform === 'win32' };
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'release-private-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo'), output = join(dir, 'review');
  const source = join(repo, 'apps/server/src/market/data');
  mkdirSync(source, { recursive: true });
  cpSync(new URL('../src/market/data', import.meta.url), source, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd: repo, env: { PATH: process.env.PATH, HOME: dir, GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_NOSYSTEM: '1' },
  });
  git('init', '--quiet');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '--quiet', '-m', 'Synthetic release');
  return { dir, repo, source, output };
}

test('preview verifies attributed data and refuses replacement or a changed payload', posix, t => {
  const { repo, output } = fixture(t);
  const report = inventory(repo, { PC_SCOUT_DB: '/private/marker' });
  assert.equal(report.inventory.configuredPrivatePaths, 1);
  assert.equal(report.inventory.totals.permitted, 25);
  assert.doesNotMatch(JSON.stringify(report), /marker/);
  const summary = preview(output, repo);
  assert.equal(summary.payloadFiles, 25);
  assert.equal(summary.distribution, 'hold');
  assert.deepEqual(summary, checkPreview(output, repo));
  assert.throws(() => preview(output, repo));
  assert.match(readFileSync(join(output, 'README.md'), 'utf8'), /CC BY 4.0/);
  assert.doesNotMatch(readFileSync(join(output, 'release.json'), 'utf8'), /configuredPrivatePaths|marker/);
  writeFileSync(join(output, '2026-W41.json'), 'damaged');
  assert.throws(() => checkPreview(output, repo));
});
