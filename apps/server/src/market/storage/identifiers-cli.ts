import { refreshIdentifiers } from './identifiers.js';

try {
  if (process.argv.length !== 2) throw new Error();
  console.log(JSON.stringify(await refreshIdentifiers()));
} catch {
  console.log(JSON.stringify({ error: 'Unable to reconcile identifiers. Check access and refresh storage history first.' }));
  process.exitCode = 1;
}
