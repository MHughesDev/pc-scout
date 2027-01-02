// Run the committed release in an isolated workspace. No operator database arguments.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const source = fileURLToPath(new URL('../', import.meta.url));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');

export function privateEnvironment(home, env = process.env) {
  return {
    PATH: env.PATH, LANG: 'C.UTF-8', TZ: 'UTC', HOME: home, TMPDIR: home,
    PC_SCOUT_MODE: 'fixtures', PC_SCOUT_DB: ':memory:', PC_SCOUT_HOST: '127.0.0.1',
    PC_SCOUT_CHROME: env.PC_SCOUT_CHROME || 'google-chrome',
    COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    npm_config_offline: 'true', npm_config_update_notifier: 'false', NO_UPDATE_NOTIFIER: '1',
  };
}

export function artifacts(root, required) {
  for (const file of required) {
    const stat = lstatSync(join(root, file), { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size) throw Error('missing_artifact');
  }
}

function command(executable, args, cwd, env) {
  const result = spawnSync(executable, args, {
    env, cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw Error('command_failed');
  return result.stdout.trim();
}

// A second line of defense after fixture mode. Record counts only, never a hostname,
// argument, stack or URL. IPC pipes are needed by the offline compiler and test runner.
function guard(home) {
  const record = join(home, 'nonlocal');
  const preload = join(home, 'local-only.cjs');
  writeFileSync(record, '', { mode: 0o600, flag: 'wx' });
  writeFileSync(preload, `
    const { Socket } = require('node:net');
    const { appendFileSync } = require('node:fs');
    const connect = Socket.prototype.connect;
    Socket.prototype.connect = function (...args) {
      const options = Array.isArray(args[0]) ? args[0][0] : args[0];
      const host = typeof options === 'object' ? options.host :
        typeof args[1] === 'string' ? args[1] : undefined;
      if (host !== undefined && !['localhost', '127.0.0.1', '::1'].includes(host)) {
        appendFileSync(${JSON.stringify(record)}, 'x');
        throw Error('Offline rehearsal');
      }
      return connect.apply(this, args);
    };
  `, { mode: 0o600, flag: 'wx' });
  return { record, options: '--require=' + JSON.stringify(preload) };
}

function checkout(home, root, env) {
  const archive = join(home, 'checkout.tar');
  const revision = command('git', ['rev-parse', '--verify', 'HEAD'], source, env);
  command('git', ['archive', '--format=tar', '-o', archive, revision], source, env);
  mkdirSync(root, { mode: 0o700 });
  command('tar', ['-xf', archive], root, env);
  rmSync(archive);
  // A dirty launcher could otherwise run against a different published revision.
  assert.equal(hash(fileURLToPath(import.meta.url)), hash(join(root, 'scripts/rehearse-release.mjs')));
  return revision;
}

// Executed by the staged server's tsx loader. Never accept an operator-supplied
// path, start workers or reuse an archive witness in this rollback exercise.
export async function recoveryTrial() {
  assert.ok(!process.env.PC_SCOUT_ARCHIVE_WITNESS);
  const { historical } = await import('../apps/server/test/fixtures/migration.ts');
  const { planMigration } = await import('../apps/server/src/inventory/migration-plan.ts');
  const { backupInventory, restoreInventory } = await import('../apps/server/src/inventory/backup.ts');
  const { profile } = await import('../apps/server/src/host/preflight.ts');
  const { Ledger } = await import('../apps/server/src/inventory/ledger.ts');
  const { registerInventory } = await import('../apps/server/src/inventory/routes.ts');
  const { localServer } = await import('../apps/server/src/access.ts');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'release-rollback-'));
  const [original, backup, working, restored] = ['previous', 'backup', 'upgrade', 'rollback'].map(f => join(dir, f));
  try {
    assert.throws(() => profile({ family: 'publication', root: dir, reserveBytes: 1,
      channels: ['catalog'], grants: [] }, {}), /missing_grant/);
    writeFileSync(original, '', { flag: 'wx', mode: 0o600 });
    const db = new DatabaseSync(original);
    try { historical(db, { version: 9, alerts: true, valuation: true, benchmarks: true }); }
    finally { db.close(); }
    const digest = hash(original);
    const baseline = backupInventory(original, backup);
    const backupHash = hash(backup);
    assert.deepEqual(restoreInventory(backup, working), baseline);
    const plan = planMigration(working, 1024 * 1024);
    assert.equal(plan.from, 9);
    assert.ok(plan.to > plan.from && !plan.enrolled);
    const started = performance.now();
    const app = localServer();
    const ledger = new Ledger(working, new Set());
    try {
      registerInventory(app, ledger, null);
      const response = await app.inject('/api/collection/summary');
      assert.equal(response.statusCode, 200);
      const counts = response.json();
      for (const field of ['runs', 'offers', 'observations']) assert.equal(counts[field], baseline.counts[field]);
    } finally {
      await app.close();
      ledger.close();
    }
    const startupMs = Math.round(performance.now() - started);
    const current = planMigration(working, 1024 * 1024);
    assert.equal(current.from, plan.to);
    assert.equal(current.pending.length, 0);
    for (const [name, count] of Object.entries(baseline.counts)) {
      // Opening an old database also seeds newer reference publications.
      if (name.startsWith('hardware_')) assert.ok(current.counts[name] >= count);
      else assert.equal(current.counts[name], count);
    }
    const rollbackStart = performance.now();
    assert.deepEqual(restoreInventory(backup, restored), baseline);
    const check = planMigration(restored, 1024 * 1024);
    assert.equal(check.from, plan.from);
    assert.deepEqual(check.counts, baseline.counts);
    assert.equal(hash(original), digest);
    assert.equal(hash(backup), backupHash);
    for (const file of [original, backup, working, restored]) {
      assert.equal(lstatSync(file).mode & 0o777, 0o600);
    }
    return { synthetic: true, from: plan.from, to: plan.to, startupMs, rollback: 'passed',
      rollbackMs: Math.round(performance.now() - rollbackStart), restoredTables: Object.keys(check.counts).length,
      restoredOffers: check.counts.offers, restoredObservations: check.counts.observations, fileMode: '0600',
      sourceAndBackupUnchanged: true, missingGrantRejected: true };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function testSummary(output) {
  const lines = stripVTControlCharacters(output).split(/\r?\n/);
  const summary = {};
  for (const field of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const match = lines.filter(line => new RegExp('^(?:#|ℹ) ' + field + ' [0-9]+$').test(line));
    assert.equal(match.length, 1);
    summary[field] = Number(match[0].split(' ').at(-1));
  }
  assert.ok(summary.tests > 0 && summary.tests === summary.pass &&
    !summary.fail && !summary.cancelled && !summary.skipped && !summary.todo);
  return summary;
}

export function journeySummary(data) {
  assert.equal(data.synthetic, true);
  const expected = new Set([390, 1280].flatMap(width =>
    ['ddr5', 'gaming', 'auction', 'closing'].map(name => name + '-' + width)));
  const runs = data.runs.map(run => {
    assert.ok(run.synthetic && expected.delete(run.scenario + '-' + run.width));
    for (const stage of ['engine', 'stream', 'visible', 'retained']) {
      assert.deepEqual(run.evidence[stage], { missing: [], unexpected: [] });
    }
    const { scenario, width, firstMs, finalMs, renderedMs, retained, groups, staleAfter15m, endedAfter15m } = run;
    assert.ok([firstMs, finalMs, renderedMs, retained, groups, staleAfter15m, endedAfter15m]
      .every(n => Number.isFinite(n) && n >= 0));
    assert.equal(staleAfter15m + endedAfter15m, retained);
    assert.equal(run.manualAlerts, 0);
    return { scenario, width, firstMs, finalMs, renderedMs, retained, groups, staleAfter15m, endedAfter15m,
      unknownShipping: run.unknownShipping.length, incompleteCosts: run.incompleteCosts.length };
  });
  assert.equal(expected.size, 0);
  return { synthetic: true, idDifferences: 0, runs };
}

function fullChecks(root, env, step, report) {
  const server = join(root, 'apps/server');
  report.tests = step('verify', () => testSummary(command('pnpm', ['verify'], root, env)));
  report.browser = step('smoke', () => {
    const status = command(process.execPath, ['apps/web/scripts/browser-smoke.mjs', '--run'], root, env);
    assert.ok(status.includes('PC Scout browser passed'));
    return 'passed';
  });
  report.journeys = step('journeys', () => journeySummary(JSON.parse(command(process.execPath,
    ['--import', 'tsx', '../web/scripts/release-scenarios/run.mjs'], server, env))));
  report.health = step('reconcile', () => {
    const { asOfMs, scope, matched, discrepant, unsupported, bundles, rows } = JSON.parse(command(
      process.execPath, ['--import', 'tsx', 'bench/reconcile-health.mjs'], server, env));
    assert.equal(scope, 'empty installation');
    assert.ok(bundles && matched > 0 && discrepant === 0 && rows.length === matched + unsupported);
    return { asOfMs, scope, matched, discrepant, unsupported, bundles };
  });
  report.scope = 'full';
}

export function rehearse(args) {
  const report = {
    format: 1, ok: false, mode: 'fixtures', upgradeStarted: false, steps: [],
    deployment: 'hold', externalNodeSocketAttempts: null,
    unverified: ['authorized recurring US inventory', 'live US auctions', 'independent identity labels',
      'settlements', 'sustained collection and recovery', 'full capacity', 'redistribution', 'host commissioning'],
  };
  let home, monitor;
  function step(name, run) {
    const item = { name, ok: false };
    report.steps.push(item);
    const start = performance.now();
    try {
      const output = run();
      if (monitor && lstatSync(monitor.record).size) throw Error('external_attempt');
      item.ok = true;
      return output;
    } finally { item.ms = Math.round(performance.now() - start); }
  }
  try {
    step('arguments', () => {
      if (process.platform === 'win32' || args.length > 1 ||
          args.length && !['--simulate-missing', '--check-install', '--check-recovery'].includes(args[0])) throw Error('unsupported');
    });
    home = mkdtempSync(join(tmpdir(), 'pc-release-'));
    const root = join(home, 'checkout');
    const env = privateEnvironment(home);
    const cache = process.env.XDG_CACHE_HOME || join(process.env.HOME, '.cache');
    env.COREPACK_HOME = process.env.COREPACK_HOME || join(cache, 'node/corepack');
    monitor = guard(home);
    env.NODE_OPTIONS = monitor.options;
    report.revision = step('checkout', () => checkout(home, root, env));
    step('artifacts', () => {
      if (args.includes('--simulate-missing')) rmSync(join(root, 'pnpm-lock.yaml'));
      artifacts(root, ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json',
        'apps/web/scripts/release-scenarios/run.mjs', 'apps/server/test/private-boundary.test.ts',
        'apps/server/src/main.ts', 'apps/web/scripts/browser-smoke.mjs', 'apps/server/bench/reconcile-health.mjs',
        'apps/server/src/host/preflight.ts', 'apps/server/test/fixtures/migration.ts']);
      report.lockSha256 = hash(join(root, 'pnpm-lock.yaml'));
    });
    step('install', () => {
      // Discover the prewarmed cache outside the clean workspace, then pin its path.
      const store = command('pnpm', ['store', 'path'], source, { ...env, HOME: process.env.HOME });
      assert.ok(isAbsolute(store) && lstatSync(store).isDirectory());
      report.pnpm = command('pnpm', ['--version'], root, env);
      report.pinned = JSON.parse(readFileSync(join(root, 'package.json'))).packageManager;
      report.pinMatched = report.pinned === 'pnpm@' + report.pnpm;
      if (!report.pinMatched) report.unverified.push('pinned package manager');
      report.node = process.version;
      command('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts', '--store-dir', dirname(store),
        '--cache-dir', join(cache, 'pnpm')], root, env);
      assert.equal(hash(join(root, 'pnpm-lock.yaml')), report.lockSha256);
      artifacts(root, ['apps/server/node_modules/tsx/package.json', 'apps/web/node_modules/vite/package.json']);
    });
    report.scope = 'install';
    if (!args.includes('--check-install')) {
      const server = join(root, 'apps/server');
      report.recovery = step('recovery', () => {
        report.upgradeStarted = true;
        return JSON.parse(command(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval',
          "import { recoveryTrial } from '../../scripts/rehearse-release.mjs'; console.log(JSON.stringify(await recoveryTrial()))"],
        server, env));
      });
      report.scope = 'recovery';
    }
    if (!args.length) fullChecks(root, env, step, report);
    report.ok = true;
  } catch {
    report.failed = report.steps.at(-1)?.name ?? 'setup';
  } finally {
    if (monitor) report.externalNodeSocketAttempts = lstatSync(monitor.record).size;
    if (home) rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32') process.umask(0o077);
  try {
    const result = rehearse(process.argv.slice(2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 2;
  } catch {
    console.error('Private rehearsal cleanup failed. Inspect the temporary directory privately.');
    process.exitCode = 2;
  }
}
