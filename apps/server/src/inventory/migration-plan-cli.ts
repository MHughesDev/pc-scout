import { planMigration } from './migration-plan.js';

const [file, reserve, ...extra] = process.argv.slice(2);
try {
  if (!file || !reserve || extra.length || !/^[1-9]\d*$/.test(reserve)) throw Error();
  console.log(JSON.stringify(planMigration(file, Number(reserve))));
} catch {
  console.error('Migration plan refused. Check arguments, stopped writers, schema, witness, integrity and disk space.');
  process.exitCode = 2;
}
