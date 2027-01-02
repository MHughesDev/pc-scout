import { isAbsolute } from 'node:path';
import { calendar } from './index.js';
try {
  const args=process.argv.slice(2);
  if (args.length>1 || (args.length && !isAbsolute(args[0]!))) throw Error('Bad arguments');
  const report=calendar(args[0]??null);
  console.log(JSON.stringify(report,null,2));
  if (report.sources.some(s=>s.incomplete)) process.exitCode=1;
} catch {
  console.error('Could not inspect calendar. Supply an optional absolute local market directory.');
  process.exitCode=2;
}
