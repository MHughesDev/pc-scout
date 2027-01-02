import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { checkPreview, classify, inventory, preview } from '../../../scripts/release-manifest.mjs';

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
  return { dir, repo, source, output, git };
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

test('restricted editions, expired permissions, credentials, DBs and exports stay outside the preview', posix, t => {
  const { repo, output, git } = fixture(t);
  const marker = 'private-synthetic-test-value';
  const extras = ['restricted/edition.json', 'expired-grant.json', 'unlicensed.json',
    'health-summary.json', 'health-summary.csv', 'health-matrix.json', 'health-matrix.csv',
    '.env.local', 'tokens.json', 'local.sqlite', 'local.sqlite-wal',
    'backups/snapshot', 'archive.tar.gz', 'logs/run', 'trace.log', 'dist/bundle.js.map',
    'exports/report.json', 'tmp/credentials.json', 'draft.tmp', marker];
  for (const extra of extras) {
    const path = join(repo, extra);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, marker);
  }
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '--quiet', '-m', 'Denied inputs');
  symlinkSync(repo, join(repo, 'loop'));
  writeFileSync(join(repo, 'untracked'), marker);
  const report = inventory(repo);
  assert.equal(report.inventory.totals.permitted, 25);
  assert.equal(report.inventory.reasons.health_export, 4);
  assert.equal(report.inventory.reasons.link_or_special, 1);
  assert.equal(report.inventory.reasons.untracked, 1);
  assert.ok(report.inventory.totals.private >= 8);
  assert.ok(report.inventory.totals.unknown >= 3);
  assert.ok(!JSON.stringify(report).includes(marker));
  const summary = preview(output, repo);
  assert.equal(summary.payloadBytes, 3_594_323);
  const files = readdirSync(output, { recursive: true, withFileTypes: true }).filter(file => file.isFile());
  assert.equal(files.length, 26);
  for (const file of files) assert.ok(!readFileSync(join(file.parentPath, file.name), 'utf8').includes(marker));
  writeFileSync(join(output, 'trace.log'), marker);
  assert.throws(() => checkPreview(output, repo));
  rmSync(join(output, 'trace.log'));
  assert.deepEqual(checkPreview(output, repo), summary);
  chmodSync(join(output, 'release.json'), 0o644);
  assert.throws(() => checkPreview(output, repo));
});

test('missing attribution, changed content and symlink substitution fail before publication', posix, t => {
  const { repo, source, output } = fixture(t);
  const notice = join(source, 'README.md'), data = join(source, '2026-W44.json');
  const bytes = readFileSync(notice);
  rmSync(notice);
  assert.throws(() => preview(output, repo));
  writeFileSync(notice, 'missing notice');
  assert.throws(() => preview(output, repo));
  writeFileSync(notice, bytes);
  const copy = join(repo, 'copy.json');
  cpSync(data, copy);
  writeFileSync(data, 'synthetic secret');
  assert.throws(() => preview(output, repo));
  rmSync(data);
  symlinkSync(copy, data);
  assert.throws(() => preview(output, repo));
  assert.equal(existsSync(output), false);
});

test('a failed review leaves the prior verified copy intact and cannot adopt interrupted output', posix, t => {
  const { repo, dir, output } = fixture(t);
  const summary = preview(output, repo);
  const failed = join(dir, 'interrupted');
  mkdirSync(failed, { mode: 0o700 });
  writeFileSync(join(failed, 'partial'), 'incomplete');
  assert.throws(() => checkPreview(failed, repo));
  assert.throws(() => preview(failed, repo));
  assert.equal(readFileSync(join(failed, 'partial'), 'utf8'), 'incomplete');
  assert.throws(() => preview(join(repo, 'release'), repo));
  assert.deepEqual(checkPreview(output, repo), summary);
});
