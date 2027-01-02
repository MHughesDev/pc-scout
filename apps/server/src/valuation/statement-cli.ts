import { statementSummary } from './statements.js';
try {
  const [file, at, ...extra] = process.argv.slice(2);
  if (!file || extra.length || (at !== undefined && !/^\d+$/.test(at))) throw Error();
  console.log(JSON.stringify(statementSummary(file, at === undefined ? Date.now() : Number(at))));
} catch {
  console.error('Statement summary unavailable. Supply an absolute inventory path and optional UTC millisecond cutoff.');
  process.exitCode = 1;
}
