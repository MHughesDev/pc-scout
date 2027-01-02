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
