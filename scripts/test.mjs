import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Resolve tsx where pnpm installed it. Pass absolute paths so Windows and POSIX
// run the same files without depending on shell expansion or Node glob versions.
const root = fileURLToPath(new URL('../', import.meta.url));
const suites = ['apps/server', 'apps/web', 'apps/connector', 'packages/core', 'packages/providers', 'packages/engine'];
const files = suites.flatMap(suite => {
  const dir = join(root, suite, 'test');
  try {
    return readdirSync(dir, { recursive: true }).filter(file => file.endsWith('.test.ts')).map(file => join(dir, file));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
});
if (!files.length) throw new Error('No tests discovered');
// The release rehearsal rejects duplicate test summaries. Run the CLI and
// connector tests inside this invocation so they count toward the same total.
for (const name of readdirSync(join(root, 'scripts'))) {
  if (name.endsWith('.test.mjs')) files.push(join(root, 'scripts', name));
}
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files.sort()], {
  cwd: join(root, 'apps/server'), stdio: 'inherit', env: { ...process.env, PC_SCOUT_MODE: 'fixtures', PC_SCOUT_DB: ':memory:' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
