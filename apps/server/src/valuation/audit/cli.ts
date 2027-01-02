import { auditInventory } from './reconcile.js';

try {
  const [file, directory, budget, ...extra] = process.argv.slice(2);
  if (!file || extra.length || directory === '' || (budget !== undefined && !/^\d+$/.test(budget))) throw Error();
  const options = directory ? { directory, budget: budget === undefined ? undefined : Number(budget) } : undefined;
  console.log(JSON.stringify(auditInventory(file, Date.now(), options)));
} catch {
  console.error('Audit unavailable. Supply an absolute inventory path, optional private proof directory and optional byte budget.');
  process.exitCode = 1;
}
