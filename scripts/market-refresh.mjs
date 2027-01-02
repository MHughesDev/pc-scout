import { catchUp, deepCatchUp, refreshWeek } from '../apps/server/src/market/refresh.mjs';

async function main([week, revision, ...extra]) {
  if (week === '--deep' || week === '--plan-deep') {
    const [from, through, ...corrections] = extra;
    const report = await deepCatchUp({ revision, from, through, corrections, preview: week === '--plan-deep' });
    if (report.blocked.length) process.exitCode = 1;
    return report;
  }
  if (extra.length) throw Error('Expected week or --catch-up followed by optional revision');
  return week === '--catch-up' ? catchUp({ revision }) : refreshWeek({ week, revision });
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
  console.log('Pricify (pricify.ai) · https://pricify.ai · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/');
} catch (error) {
  if (error.progress) console.error(JSON.stringify(error.progress));
  console.error(error.message);
  process.exitCode = 1;
}
