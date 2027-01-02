// Run the committed release in an isolated workspace. No operator database arguments.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

export function rehearse(args) {
  const report = {
    format: 1, ok: false, mode: 'fixtures', upgradeStarted: false, steps: [],
    deployment: 'hold', externalNodeSocketAttempts: null,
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
          args.length && !['--simulate-missing', '--check-install'].includes(args[0])) throw Error('unsupported');
    });
    home = mkdtempSync(join(tmpdir(), 'pc-release-'));
    const root = join(home, 'checkout');
    const env = privateEnvironment(home);
    monitor = guard(home);
    env.NODE_OPTIONS = monitor.options;
    report.revision = step('checkout', () => checkout(home, root, env));
    step('artifacts', () => {
      if (args.includes('--simulate-missing')) rmSync(join(root, 'pnpm-lock.yaml'));
      artifacts(root, ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json',
        'apps/server/src/main.ts', 'apps/web/scripts/browser-smoke.mjs', 'apps/server/bench/reconcile-health.mjs']);
      report.lockSha256 = hash(join(root, 'pnpm-lock.yaml'));
    });
    step('install', () => {
      // Discover the prewarmed cache outside the clean workspace, then pin its path.
      const store = command('pnpm', ['store', 'path'], source, { ...env, HOME: process.env.HOME });
      assert.ok(isAbsolute(store) && lstatSync(store).isDirectory());
      report.pnpm = command('pnpm', ['--version'], root, env);
      report.pinned = JSON.parse(readFileSync(join(root, 'package.json'))).packageManager;
      report.node = process.version;
      command('pnpm', ['install', '--offline', '--frozen-lockfile', '--store-dir', dirname(store)], root, env);
      assert.equal(hash(join(root, 'pnpm-lock.yaml')), report.lockSha256);
      artifacts(root, ['apps/server/node_modules/tsx/package.json', 'apps/web/node_modules/vite/package.json']);
    });
    report.scope = 'install';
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
