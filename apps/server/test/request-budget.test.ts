import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedPolicy, grantFor, wireIdentity } from '@pc-scout/providers/wire-budget';
import { requestIdentity, withAdapter, withRequestGuard } from '../../../packages/providers/src/runtime/request-guard.js';

const policy = checkedPolicy({
  limits: { global: 10, provider: 5, host: 4, grant: 1 },
  routes: [
    { provider: 'sale', host: 'api.example', grant: 'test', channels: ['interactive', 'scheduled'] },
    { provider: 'weekly', host: 'raw.example', grant: 'test', channels: ['publication'] },
  ],
});

test('concurrent adapter scopes and shared grant labels omit secrets and reject unknown routes', async () => {
  const url = 'https://API.example/token?key=private';
  const lookup = async () => { await Promise.resolve(); return requestIdentity(url); };
  const [adHoc, other] = await Promise.all([
    withAdapter('sale', lookup),
    withAdapter('second', () => withRequestGuard(() => {}, lookup, undefined, undefined, 'scheduled')),
  ]);
  assert.deepEqual(adHoc, { channel: 'interactive', provider: 'sale', host: 'api.example' });
  assert.deepEqual(other, { channel: 'scheduled', provider: 'second', host: 'api.example' });
  assert.equal(grantFor(policy, adHoc), 'test');
  assert.equal(grantFor(policy, other), undefined);
  assert.equal(grantFor(policy, wireIdentity('publication', 'weekly', 'https://raw.example')), 'test');
  assert.equal(grantFor(policy, wireIdentity('interactive', 'weekly', 'https://raw.example')), undefined);
  assert.throws(() => requestIdentity(url), /scope/);
  assert.throws(() => wireIdentity('interactive', 'sale', 'https://secret@api.example'), /scope/);
  assert.throws(() => checkedPolicy({ ...policy, routes: [...policy.routes, ...policy.routes] }), /route/);
  assert.throws(() => checkedPolicy({ ...policy, limits: { ...policy.limits, host: 0 } }), /policy/);
});

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { budgetDispatch, budgetReport, initializeBudget, reserveWire } from '@pc-scout/providers/wire-budget';

function child(path: string, channel: string) {
  const program = `
    import { budgetDispatch, wireIdentity, BudgetDenied } from '@pc-scout/providers/wire-budget';
    process.send('ready');
    process.once('message', async () => {
      const scope = wireIdentity(process.argv[2], 'sale', 'https://api.example/?key=secret');
      try {
        await budgetDispatch(process.argv[1], scope, null, async () => { process.send('sent'); return new Response(); });
      } catch (e) {
        if (!(e instanceof BudgetDenied) || !e.until) throw e;
        process.send('blocked');
      }
      process.disconnect();
    });
  `;
  return spawn(process.execPath, ['--input-type=module', '-e', program, path, channel],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
}

test('two processes race one grant slot across scheduled and interactive dispatch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-race-')), path = join(dir, 'budget.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeBudget(path, policy);
  const workers = ['interactive', 'scheduled'].map(channel => child(path, channel));
  t.after(() => { for (const worker of workers) if (worker.exitCode === null) worker.kill(); });
  const exited = workers.map(worker => once(worker, 'exit'));
  const receive = () => Promise.all(workers.map(async (worker, i) => {
    const message = once(worker, 'message').then(([value]) => value);
    return Promise.race([message, exited[i]!.then(() => { throw Error('Budget child exited early'); })]);
  }));
  assert.deepEqual(await receive(), ['ready', 'ready']);
  const results = receive();
  // An active commit can hold an exclusive lock as both connections open.
  // Make the first schema read race deterministic, without delaying a send.
  const competing = new DatabaseSync(path);
  const outcome = Promise.allSettled([results]);
  try {
    competing.exec('BEGIN EXCLUSIVE');
    workers.forEach(worker => worker.send('start'));
    await sleep(100);
    competing.exec('ROLLBACK');
  } finally { competing.close(); }
  await outcome;
  assert.deepEqual((await results).sort(), ['blocked', 'sent']);
  assert.deepEqual((await Promise.all(exited)).map(([code]) => code), [0, 0]);
  const report = budgetReport(path);
  assert.equal(report.find(r => r.outcome === 'dispatched')?.n, 1);
  assert.equal(report.find(r => r.scope === 'grant_id')?.n, 1);
});

test('abandoned reservations consume capacity across providers and survive restart and time reversal', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-')), path = join(dir, 'budget.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeBudget(path, policy);
  assert.throws(() => initializeBudget(path, policy));
  const id = wireIdentity('scheduled', 'sale', 'https://api.example');
  const sibling = wireIdentity('publication', 'weekly', 'https://raw.example');
  assert.ok(reserveWire(path, id, () => 100).token);
  assert.equal(reserveWire(path, sibling, () => 101).until, 3_600_100);
  assert.throws(() => reserveWire(path, id, () => 99));
  let sent = 0;
  const send = async () => { sent++; return new Response(); };
  assert.throws(() => budgetDispatch(path, sibling, null, send, () => 3_600_099));
  await budgetDispatch(path, sibling, null, send, () => 3_600_100);
  assert.equal(sent, 1);
  assert.throws(() => budgetDispatch(path, { ...sibling, provider: 'unknown' }, null, send, () => 3_600_101));
  assert.throws(() => budgetDispatch(join(dir, 'missing'), id, null, send));
  assert.equal(sent, 1);
  assert.equal(budgetReport(path).find(r => r.outcome === 'denied')?.n, 1);
});

import { providerFetch, startProviderQuality } from '@pc-scout/providers';
import { publicationRequest } from '@pc-scout/providers/wire-budget';

test('real transport spends once per policy, credential, retry and detail attempt, zero on either cache', async t => {
  const root = mkdtempSync(join(tmpdir(), 'wire-'));
  const path = join(root, 'test.sqlite');
  const previous = process.env.PC_SCOUT_BUDGET_DB;
  t.after(() => {
    if (previous === undefined) delete process.env.PC_SCOUT_BUDGET_DB;
    else process.env.PC_SCOUT_BUDGET_DB = previous;
    rmSync(root, { recursive: true, force: true });
  });
  initializeBudget(path, { ...policy, limits: { global: 10, host: 10, provider: 10, grant: 10 } });
  process.env.PC_SCOUT_BUDGET_DB = path;
  let wires = 0, first = true;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    wires++;
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    if (url.endsWith('/detail') && first) { first = false; return new Response(null, { status: 500 }); }
    return new Response('accepted');
  });
  const quality = startProviderQuality();
  const opts = { providerId: 'sale', rps: 100, burst: 10 };
  await quality.run(() => withAdapter('sale', async () => {
    await providerFetch('https://api.example/oauth', { ...opts, method: 'POST', body: 'private' });
    for (const page of ['/page', '/detail', '/page']) {
      await providerFetch('https://api.example' + page, { ...opts, checkRobots: true, retries: 1 });
    }
  }));
  const stats = quality.snapshot();
  assert.equal(stats.requests, 5);
  assert.equal(stats.cacheHits, 1);
  assert.equal(stats.policyCacheHits, 1);
  assert.equal(wires, 5);
  const report = budgetReport(path);
  assert.equal(report.find(r => r.outcome === 'dispatched')?.n, 5);
  assert.equal(report.find(r => r.outcome === 'reserved')?.n, 5);
  assert.equal(report.find(r => r.outcome === 'finished')?.n, 5);
  assert.doesNotMatch(JSON.stringify(report), /private|https|example|sale|test/);
  process.env.PC_SCOUT_BUDGET_DB = join(root, 'missing');
  await assert.rejects(withAdapter('sale', () => providerFetch('https://api.example/next', opts)), /denied/);
  assert.equal(wires, 5);
});

test('publisher pause survives reopen and applies to sibling routes until the longer reset', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pause-')), path = join(root, 'test.sqlite');
  const previous = process.env.PC_SCOUT_BUDGET_DB;
  t.after(() => {
    if (previous === undefined) delete process.env.PC_SCOUT_BUDGET_DB;
    else process.env.PC_SCOUT_BUDGET_DB = previous;
    rmSync(root, { recursive: true, force: true });
  });
  initializeBudget(path, { ...policy, limits: { global: 5, host: 5, provider: 5, grant: 5 } });
  process.env.PC_SCOUT_BUDGET_DB = path;
  const target = wireIdentity('interactive', 'sale', 'https://api.example');
  const request = async () => new Response(null, { status: 429, headers: {
    'retry-after': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '8000',
  } });
  await publicationRequest('weekly', 'https://raw.example', {}, request, () => 500);
  assert.equal(reserveWire(path, target, () => 7_999_999).until, 8_000_000);
  assert.ok(reserveWire(path, target, () => 8_000_000).token);
  assert.equal(budgetReport(path).find(r => r.scope === 'publisher')?.n, 1);
});

test('if the authority cannot store headers, its open dispatch blocks a second wire attempt', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-failure-')), path = join(dir, 'budget.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeBudget(path, { ...policy, limits: { global: 5, host: 5, provider: 5, grant: 5 } });
  const id = wireIdentity('scheduled', 'sale', 'https://api.example');
  let time = 10;
  await assert.rejects(budgetDispatch(path, id, null, async () => {
    time--; // fail the monotone-clock check as a response arrives
    return new Response(null, { status: 429, headers: { 'retry-after': '80000' } });
  }, () => time), /unavailable/);
  assert.equal(reserveWire(path, id, () => 7_000_000).until, Number.MAX_SAFE_INTEGER);
  assert.equal(budgetReport(path).find(r => r.outcome === 'dispatched')?.n, 1);
  assert.equal(budgetReport(path).find(r => r.outcome === 'finished'), undefined);
});

test('an unresolved first dispatch reports both the publisher fence and the occupied grant', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-overlap-')), path = join(dir, 'budget.db');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeBudget(path, policy);
  const id = wireIdentity('interactive', 'sale', 'https://api.example');
  const pending = Promise.withResolvers<Response>();
  const first = budgetDispatch(path, id, null, () => pending.promise, () => 100);
  try {
    assert.equal(reserveWire(path, { ...id, channel: 'scheduled' }, () => 100).until, Number.MAX_SAFE_INTEGER);
    assert.deepEqual(budgetReport(path).filter(r => r.outcome === 'deferred').map(r => r.scope), ['grant_id', 'publisher']);
  } finally {
    pending.resolve(new Response());
    await first;
  }
  assert.equal(reserveWire(path, { ...id, channel: 'scheduled' }, () => 101).until, 3_600_100);
  assert.equal(budgetReport(path).find(r => r.scope === 'grant_id')?.n, 2);
});
