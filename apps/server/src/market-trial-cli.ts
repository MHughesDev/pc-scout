import { marketTrial } from './market-trial.js';

const stop = new AbortController();
const cancel = () => stop.abort();
process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);
try {
  const result = await marketTrial(process.argv.slice(2), stop.signal);
  console.log(JSON.stringify(result));
  if (result.state === 'measured') {
    if (result.outcome !== 'matched' || !result.matchedReopened) process.exitCode = 1;
  } else if (result.state !== 'ready') process.exitCode = 2;
} catch {
  console.error(JSON.stringify({ state: 'trial_failed' }));
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', cancel);
  process.removeListener('SIGTERM', cancel);
}
