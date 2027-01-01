import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { defaultRegistry, defineProvider, providerFetch, ProviderRegistry } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { collectDue } from '../src/saved/headless.js';

const start = Date.now() - 1000;
const source = 'mercadolibre-ar';
const privateText = /private|DDR5|merchant|\.sqlite|mercadolibre/i;

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-private-'));
  const file = join(dir, 'inventory.sqlite');
  const env = {
    PC_SCOUT_MODE: 'live', PC_SCOUT_SCHEDULED: '1', PC_SCOUT_REQUESTS_PER_HOUR: '10',
    PC_SCOUT_SOURCE_PER_HOUR: '10', PC_SCOUT_DB: file, PC_SCOUT_ACCESS_TOKEN: 'private-credential',
  };
  const before = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const open = () => new Ledger(file, new Set([source]));
  const save = (q = 'DDR5', enabled = true) => {
    const ledger = open();
    try {
      ledger.saved.save({ name: 'Private schedule', enabled, intervalMinutes: 60,
        query: { mode: 'part', category: 'memory', q, includeProviders: [source] } }, undefined, start, () => 0);
    } finally { ledger.close(); }
  };

  let respond = async (_init: RequestInit) => Response.json({});
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    return respond(init);
  });
  const registry = new ProviderRegistry([defineProvider({
    definition: { ...defaultRegistry.get(source)!.definition, credentials: undefined },
    async fetch(ctx) {
      await providerFetch('https://private.invalid/', { providerId: source, rps: 100, retries: 0, signal: ctx.signal });
      return [{ externalId: 'private-id', title: 'DDR5 2x16GB private RAM', price: 120, currency: 'USD',
        url: 'https://merchant.org/private' }];
    },
  })]);
  const clock = { ms: start };
  const args = ['--run', '--db=' + file];
  const run = async (extra: string[] = [], signal?: AbortSignal) => {
    const result = await collectDue([...args, ...extra], { now: () => clock.ms, registry, signal });
    assert.doesNotMatch(JSON.stringify(result), privateText);
    assert.ok(!result.error);
    return result;
  };
  return { file, open, save, registry, clock, args, calls, run, answer: (fn: typeof respond) => { respond = fn; } };
}

test('headless collection requires explicit bounded arguments, both environment gates and individual consent', async t => {
  const f = fixture(t);
  f.save('DDR5', false);
  for (const args of [[], ['--run'], [f.args[1]!], ['--run', '--db=:memory:'], ['--run', '--db=relative'],
    ...['--run', '--db=' + f.file, '--max-jobs=0', '--max-jobs=101', '--max-seconds=601', '--max-seconds=1.5',
      '--query=private'].map(extra => [...f.args, extra])]) {
    assert.equal((await collectDue(args)).error, 'invalid_arguments');
  }
  process.env.PC_SCOUT_MODE = 'fixtures';
  assert.equal((await collectDue(f.args)).error, 'collection_disabled');
  process.env.PC_SCOUT_MODE = 'live';
  delete process.env.PC_SCOUT_SCHEDULED;
  assert.equal((await collectDue(f.args)).error, 'collection_disabled');
  process.env.PC_SCOUT_SCHEDULED = '1';
  process.env.PC_SCOUT_REQUESTS_PER_HOUR = '-1';
  assert.equal((await collectDue(f.args)).error, 'invalid_limits');
  process.env.PC_SCOUT_REQUESTS_PER_HOUR = '1';
  const result = await f.run();
  assert.equal(result.claimed, 0);
  assert.equal(result.schedules.paused, 1);
  assert.equal(f.calls.length, 0);
});

test('refuses missing, unrelated, outdated or unsafe databases without creating or upgrading them', async t => {
  const f = fixture(t);
  const refused = async () => assert.deepEqual(await collectDue(f.args), { error: 'database_refused' });
  await refused();
  assert.equal(existsSync(f.file), false);
  writeFileSync(f.file, 'private data');
  await refused();
  rmSync(f.file);
  const old = new DatabaseSync(f.file);
  old.exec('PRAGMA user_version = 1');
  old.close();
  await refused();
  const verify = new DatabaseSync(f.file);
  assert.equal(verify.prepare('PRAGMA user_version').get()?.user_version, 1);
  verify.close();
  rmSync(f.file);
  if (process.getuid) {
    f.save();
    chmodSync(f.file, 0o666);
    await refused();
  }
  assert.equal(f.calls.length, 0);
});

test('a corrupt queue head cannot starve a due neighbor or spend its request budget', async t => {
  const f = fixture(t);
  f.save('DDR3');
  f.save('DDR4');
  f.save('DDR5');
  const db = new DatabaseSync(f.file);
  // A withdrawn schema and a restored window with missing checkpoints.
  db.exec(`
    UPDATE saved_searches SET format = 42, next_ms = next_ms - 2 WHERE rowid = 1;
    UPDATE saved_searches SET window_ms = next_ms, next_ms = next_ms - 1 WHERE rowid = 2;
  `);
  db.close();
  const report = await f.run(['--max-jobs=1']);
  assert.equal(report.schedules.invalid, 2);
  assert.equal(report.schedules.due, 0);
  assert.equal(report.claimed, 1);
  assert.equal(report.work.completed, 1);
  assert.equal(report.work.observations, 1);
  assert.equal(report.work.reservations, 1);
  assert.equal((await f.run()).claimed, 0);
  assert.equal(f.calls.length, 1);
});

test('overlap and restart preserve one write per window and expose only aggregate work', async t => {
  const f = fixture(t);
  f.save();
  const entered = Promise.withResolvers<void>();
  const done = Promise.withResolvers<Response>();
  f.answer(async () => { entered.resolve(); return done.promise; });
  const active = f.run();
  await entered.promise;
  const overlap = await f.run();
  assert.equal(overlap.schedules.leased, 1);
  assert.equal(overlap.claimed, 0);
  const otherProcess = runCli(f.args);
  assert.equal(otherProcess.claimed, 0);
  assert.equal(otherProcess.schedules.leased, 1);
  done.resolve(Response.json({}));
  const first = await active;
  assert.equal(first.work.completed, 1);
  assert.equal(first.work.observations, 1);
  assert.equal(first.work.reservations, 1);
  assert.equal((await f.run()).claimed, 0);
  f.clock.ms += 3600_000;
  f.answer(async () => Response.json({}));
  assert.equal((await f.run()).work.observations, 1);
  const ledger = f.open();
  assert.equal(ledger.summary().offers, 1);
  assert.equal(ledger.history(1).items.length, 2);
  ledger.close();
  assert.equal(f.calls.length, 2);
});

test('the job limit leaves work due and hourly reservations survive independent invocations', async t => {
  const f = fixture(t);
  f.save();
  f.save('DDR4');
  process.env.PC_SCOUT_SOURCE_PER_HOUR = '1';
  const first = await f.run(['--max-jobs=1']);
  assert.equal(first.reason, 'limit');
  assert.equal(first.claimed, 1);
  assert.equal(first.schedules.due, 1);
  assert.equal(first.schedules.waiting, 1);
  assert.equal(first.schedules.delayed, 0);
  const second = await f.run();
  assert.equal(second.work.deferred, 1);
  assert.equal(second.work.observations, 0);
  assert.equal(second.schedules.deferred, 1);
  assert.equal(second.schedules.delayed, 1);
  assert.equal(second.schedules.waiting, 1);
  assert.equal(second.schedules.due, 0);
  assert.equal(f.calls.length, 1);
});

test('cancellation and deadline abort the request, keep its reservation and yield the lease', async t => {
  const f = fixture(t);
  f.save();
  const entered = Promise.withResolvers<void>();
  f.answer(async init => {
    entered.resolve();
    return new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('private error')), { once: true });
    });
  });
  const stop = new AbortController();
  const running = f.run([], stop.signal);
  await entered.promise;
  stop.abort();
  const interrupted = await running;
  assert.equal(interrupted.reason, 'cancelled');
  assert.equal(interrupted.work.reservations, 1);
  assert.equal(interrupted.schedules.due, 1);
  const timed = await f.run(['--max-seconds=1']);
  assert.equal(timed.reason, 'deadline');
  assert.equal(timed.schedules.leased, 0);
  assert.equal(timed.work.observations, 0);
  process.env.PC_SCOUT_REQUESTS_PER_HOUR = '2';
  assert.equal((await f.run()).work.deferred, 1);
  const ledger = f.open();
  assert.equal(ledger.summary().runs, 0);
  ledger.close();
  assert.equal(f.calls.length, 2);
});

test('CLI exits without listeners, side downloads or sensitive output and flags quarantined schedules', t => {
  const f = fixture(t);
  f.save();
  const db = new DatabaseSync(f.file);
  db.exec('UPDATE saved_searches SET format = 42');
  db.close();
  const report = runCli(f.args);
  assert.equal(report.schedules.invalid, 1);
  assert.equal(report.claimed, 0);
});

function runCli(args: string[]) {
  const cli = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    globalThis.fetch = () => { process.exit(77); };
    await import('./src/saved/collect-cli.ts');
  `, 'collect', ...args], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(cli.status, 0, cli.stderr);
  assert.doesNotMatch(cli.stdout + cli.stderr, privateText);
  return JSON.parse(cli.stdout);
}

test('failed requests record the attempt and report a pending retry without disclosing transport errors', async t => {
  const f = fixture(t);
  f.save();
  f.answer(async () => { throw new Error('private-credential'); });
  const result = await f.run();
  assert.equal(result.work.failed, 1);
  assert.equal(result.work.observations, 0);
  assert.equal(result.schedules.retrying, 1);
  assert.equal(f.calls.length, 1);
});
