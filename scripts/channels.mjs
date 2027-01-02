// Offline catalog and cohort arithmetic. Never read credentials or make a network request.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const fields = ['id', 'channel', 'family', 'priority', 'role', 'effort', 'cost', 'move', 'constraint', 'url'];
const priorities = ['first', 'next', 'test', 'hold'];
const sources = ['stores', 'web', 'ai', 'buyers', 'aws'];
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
export function validate(rows) {
  const ids = new Set();
  for (const row of rows) {
    if (!row || Object.keys(row).length !== fields.length ||
        fields.some(k => typeof row[k] !== 'string' || !row[k].trim() || /[\r\n]/.test(row[k])) ||
        !/^[a-z][a-z0-9-]+$/.test(row.id) || ids.has(row.id) || !priorities.includes(row.priority) ||
        !['discover', 'activate', 'retain'].includes(row.role) || !['low', 'medium', 'high'].includes(row.effort)) {
      throw Error('Invalid or duplicate channel ' + row?.id);
    }
    const url = new URL(row.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid reference ' + row.id);
    ids.add(row.id);
  }
  return rows;
}
export function catalog() {
  const rows = sources.flatMap(name => readJson(new URL('../research/distribution/' + name + '.json', import.meta.url)));
  return validate(rows).sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority));
}
export function csv(rows) {
  const quote = s => {
    if (/^\s*[=+@-]/.test(s)) throw Error('Unsafe spreadsheet field');
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return [fields.join(','), ...rows.map(row => fields.map(k => quote(row[k])).join(','))].join('\n') + '\n';
}

const counts = ['visitors','signups','paid','activated','repeat','renewalsDue','renewed','spendCents','minutes','hourlyCents'];
const ratio = (n, d) => d === 0 ? null : n / d;
export function cohort(data, channels = catalog()) {
  if (!data || !channels.some(row => row.id === data.channel && row.role === 'discover') ||
      Object.keys(data).length !== counts.length + 1 ||
      counts.some(k => !Number.isSafeInteger(data[k]) || data[k] < 0 || data[k] > 1_000_000_000)) {
    throw Error('Expected one discovery channel and nonnegative integer aggregates only');
  }
  const { visitors, signups, paid, activated, repeat, renewalsDue, renewed, spendCents, minutes, hourlyCents } = data;
  if (visitors < signups || signups < paid || paid < activated || activated < repeat ||
      paid < renewalsDue || renewalsDue < renewed) throw Error('Impossible funnel counts');
  if (!Number.isSafeInteger(minutes * hourlyCents)) throw Error('Labor out of range');
  const total = spendCents + Math.round(minutes * hourlyCents / 60);
  return {
    ...data, acquisitionCents: total, visitorToPaid: ratio(paid, visitors), signupToPaid: ratio(paid, signups),
    paidToActivated: ratio(activated, paid), repeatPerActivated: ratio(repeat, activated),
    firstRenewal: ratio(renewed, renewalsDue), cashCacCents: ratio(spendCents, paid),
    loadedCacCents: ratio(total, paid), costPerRenewedCents: renewalsDue === paid ? ratio(total, renewed) : null,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [arg, file, ...extra] = process.argv.slice(2);
  const rows = catalog();
  if (extra.length || (file && arg !== '--cohort')) throw Error('Unexpected arguments');
  if (arg === '--csv') process.stdout.write(csv(rows));
  else if (arg === '--json') console.log(JSON.stringify(rows, null, 2));
  else if (arg === '--cohort' && file) console.log(JSON.stringify(cohort(readJson(file), rows), null, 2));
  else if (!arg || priorities.some(priority => arg === '--priority=' + priority)) {
    for (const row of rows) if (!arg || arg.endsWith('=' + row.priority)) {
      console.log([row.priority, row.id, row.role, row.effort, row.channel].join('\t'));
    }
  } else throw Error('Usage: node scripts/channels.mjs [--priority=first|next|test|hold | --csv | --json | --cohort FILE]');
}
