import { bounded, preview, publish, rollback } from './store.js';

function command([mode,dir,scopeFile,input,candidate,active]: string[]) {
  if (!dir || !scopeFile) throw Error();
  if (mode === 'rollback') return rollback(dir, scopeFile, Date.now());
  if (!input) throw Error();
  const scope = JSON.parse(bounded(scopeFile, 1_000_000));
  const table = bounded(input, 2_000_000);
  if (mode === 'preview') return preview(dir, scope, table, Date.now());
  if (mode === 'publish' && active && candidate) {
    return publish(dir, scope, table, Date.now(), { candidate, active: active === 'none' ? null : active });
  }
  throw Error();
}
try { console.log(JSON.stringify(command(process.argv.slice(2)))); }
catch (e) {
  const code = e instanceof Error && /^[a-z]+(?:-[a-z]+)+$/.test(e.message) ? e.message : 'invalid-input-or-storage';
  console.error(code);
  process.exitCode = 1;
}
