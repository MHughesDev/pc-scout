import { collectDue } from './headless.js';

if (process.platform !== 'win32') process.umask(0o077);
const controller = new AbortController();
const cancel = () => controller.abort();
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);
try {
  const report = await collectDue(process.argv.slice(2), { signal: controller.signal });
  console.log(JSON.stringify(report));
  if (report.error) process.exitCode = 2;
  else if (report.reason === 'cancelled' || report.reason === 'deadline') process.exitCode = 1;
} catch {
  // Never print transport errors, database paths or configuration values.
  console.log(JSON.stringify({ error: 'collection_failed' }));
  process.exitCode = 1;
} finally {
  process.off('SIGINT', cancel);
  process.off('SIGTERM', cancel);
}
