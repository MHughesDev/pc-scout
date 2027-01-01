import { setTimeout as sleep } from 'node:timers/promises';
import { acquire, selection, wakeIn } from './acquire.js';

if (process.platform !== 'win32') process.umask(0o077);
const plan = selection(process.argv.slice(2));
const stop = new AbortController();
const cancel = () => stop.abort();
process.on('SIGTERM', cancel);
process.on('SIGINT', cancel);
try {
  if (!plan) {
    console.log(JSON.stringify({ error: 'invalid_arguments', example: '--run=catalog,storage,identifiers,histories,weekly' }));
    process.exitCode = 2;
  } else {
    do {
      const report = await acquire(plan, { signal: stop.signal });
      console.log(JSON.stringify(report));
      process.exitCode = report.ok ? 0 : 1;
      if (plan.action !== 'watch' || stop.signal.aborted) break;
      await sleep(wakeIn(report.reports, Date.now()), undefined, { signal: stop.signal });
    } while (!stop.signal.aborted);
  }
} catch {
  if (!stop.signal.aborted) {
    console.log(JSON.stringify({ error: 'acquisition_failed' }));
    process.exitCode = 1;
  }
} finally {
  process.off('SIGTERM', cancel);
  process.off('SIGINT', cancel);
}
