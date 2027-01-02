import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../../../ops/host/render.mjs';

test('private user templates have fixed commands and refuse substitution', () => {
  const unit = render('linux', '/opt/node', '/opt/scout/apps/server', '/srv/scout/grants.json');
  assert.match(unit, /RestartPreventExitStatus=2/);
  assert.match(unit, /UMask=0077/);
  assert.throws(() => render('linux', '/bin/node', '/a', '/tmp/%n'));
  const task = render('windows', 'C:\\Node\\node.exe', 'C:\\Scout App', 'C:\\Config\\profile.json');
  assert.match(task, /IgnoreNew/);
  assert.match(task, /<Enabled>false/);
  assert.throws(() => render('windows', 'C:\\Node', 'C:\\Scout App', 'C:\\Config\\<evil>'));
});

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { supervise, withSupervisorsStopped } from '../src/host/supervisor.js';

test('one owner per profile, maintenance skips active and read is repeated before every start', async t => {
  const root = mkdtempSync(join(tmpdir(), 'watch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = { root, family: 'publication' as const, grants: ['weekly'], channels: ['weekly'], reserveBytes: 1 };
  let starts = 0;
  const signal = new AbortController().signal;
  const delays: number[] = [];
  const launch = async () => {
    starts++;
    await assert.rejects(supervise(() => profile, launch, signal), /locked/);
    await assert.rejects(withSupervisorsStopped([root], async () => {}), /locked/);
    return starts < 3 ? 'crashed' as const : 'idle' as const;
  };
  await assert.rejects(supervise(() => {
    if (starts === 3) throw Error('revoked');
    return profile;
  }, launch, signal, async ms => { delays.push(ms); }), /revoked/);
  assert.deepEqual(delays, [10_000,20_000,900_000]);
  assert.equal(starts, 3);
  assert.equal(JSON.parse(readFileSync(join(root, '.pc-beat.json'), 'utf8')).state, 'idle');
  await withSupervisorsStopped([root], async () => {});
});

import { statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { recordCompletion, runPass } from '../src/host/supervisor.js';

test('abandoned OS locks recover, heartbeat age cannot displace a live owner, logs rotate', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reboot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, '.pc-supervisor.sqlite');
  writeFileSync(lock, '', { mode: 0o600 });
  const child = spawn(process.execPath, ['-e', `
    const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec('BEGIN IMMEDIATE'); process.send('ready'); setInterval(()=>{},10000)`, lock],
    { stdio: ['ignore','ignore','ignore','ipc'] });
  try {
    await once(child, 'message');
    recordCompletion(root, 'completed', 1, 100);
    await assert.rejects(withSupervisorsStopped([root], async () => {}), /locked/);
  } finally {
    const exit = once(child, 'exit');
    child.kill('SIGKILL');
    await exit;
  }
  await withSupervisorsStopped([root], async () => {});
  writeFileSync(join(root, '.pc-passes.log'), 'x'.repeat(65536));
  recordCompletion(root, 'hung', 60_001, 10_000);
  for (const file of ['.pc-passes.previous', '.pc-passes.log', '.pc-beat.json']) {
    const s = statSync(join(root, file));
    assert.ok(s.size <= 65536);
    assert.equal(s.mode & 0o077, 0);
  }
  const p = { root, family: 'publication' as const, grants: ['weekly'], channels: ['weekly'], reserveBytes: 1 };
  assert.equal(await runPass('/missing', p, new AbortController().signal, 1, 5), 'hung');
  const stop = new AbortController();
  const pending = runPass('/missing', p, stop.signal);
  stop.abort();
  assert.equal(await pending, 'stopped');
});
