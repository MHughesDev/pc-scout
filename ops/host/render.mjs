import { posix, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

// Print only. No scheduler access, command shell or environment expansion.
export function render(target, node, server, profile) {
  const linux = target === 'linux';
  if (!linux && target !== 'windows') throw Error('Unknown host');
  for (const path of [node, server, profile]) {
    if (!(linux ? posix : win32).isAbsolute(path) || !/^[a-zA-Z0-9.:_ /\\-]+$/.test(path) ||
      (linux ? /[:\\]/.test(path) : !/^[a-zA-Z]:\\/.test(path))) throw Error('Use plain absolute paths');
  }
  const args = '--import tsx src/host/supervisor.ts --supervise "' + profile + '"';
  if (linux) return `[Unit]
Description=PC Scout private collector
StartLimitBurst=3
StartLimitIntervalSec=600
[Service]
Type=simple
WorkingDirectory=${server}
ExecStart="${node}" ${args}
UMask=0077
Restart=on-failure
RestartPreventExitStatus=2
RestartSec=60
TimeoutStopSec=30
KillMode=control-group
[Install]
WantedBy=default.target
`;
  return `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><Enabled>false</Enabled><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>
<Actions><Exec><Command>${node}</Command><Arguments>${args}</Arguments><WorkingDirectory>${server}</WorkingDirectory></Exec></Actions>
</Task>`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 6) process.exitCode = 2;
  else console.log(render(...process.argv.slice(2)));
}
