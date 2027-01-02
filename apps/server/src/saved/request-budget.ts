import { readFileSync } from 'node:fs';
import { budgetReport, initializeBudget } from '@pc-scout/providers/wire-budget';

// Explicit private, one-time enrollment. No credential, URL or grant names
// are returned. This command cannot reset, copy or replace spent quota.
const [action, input, ...extra] = process.argv.slice(2);
try {
  const path = process.env.PC_SCOUT_BUDGET_DB;
  if (!path || extra.length) throw Error();
  if (action === '--initialize' && input) {
    initializeBudget(path, JSON.parse(readFileSync(input, 'utf8')));
  } else if (action !== '--report' || input) throw Error();
  console.log(JSON.stringify({ counts: budgetReport(path) }));
} catch {
  console.error('Budget operation refused. Check the private authority file and policy.');
  process.exitCode = 2;
}
