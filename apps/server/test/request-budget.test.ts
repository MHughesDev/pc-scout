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
  workers.forEach(worker => worker.send('start'));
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
