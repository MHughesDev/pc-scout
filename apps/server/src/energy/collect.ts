import { collectEnergy } from './edition.js';
import type { RequestResult } from './api.js';
import { loadSnapshots } from './snapshot.js';

const args = process.argv.slice(2);
const requests: RequestResult[] = [];
try {
  if (!args.length) {
    const tables = loadSnapshots().map(({ source, rows }) => ({ id: source.id, updated: source.updated, rows: rows.length }));
    console.log(JSON.stringify({ status: 'bundled', tables, requests }));
  } else if (args.length === 2 && args[0] === '--run') {
    const result = await collectEnergy(args[1]!, { requests });
    console.log(JSON.stringify({ ...result, requests }));
  } else {
    console.error('Usage: collect.ts [--run ABSOLUTE_PRIVATE_ROOT]');
    process.exitCode = 2;
  }
} catch (error) {
  const reason = error instanceof Error && /^Invalid ENERGY STAR [a-z -]+$/.test(error.message) ?
    error.message : 'Transport, storage or decoding error';
  console.error(JSON.stringify({ status: 'failed', reason, requests }));
  process.exitCode = 1;
}
