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
