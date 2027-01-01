import { catchUp, refreshWeek } from '../apps/server/src/market/refresh.mjs';

const [week, revision, ...extra] = process.argv.slice(2);
if (extra.length) throw new Error('Usage: pnpm market:refresh [YYYY-Www|--catch-up] [source-commit]');
const result = week === '--catch-up' ? await catchUp({ revision }) : await refreshWeek({ week, revision });
console.log(JSON.stringify(result));
console.log('Pricify (pricify.ai) · https://pricify.ai · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/');
console.log('Restart PC Scout to load the validated historical release.');
