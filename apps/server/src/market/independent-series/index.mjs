import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sourceHash = '028332b92c337995aeb187dca2d2a7fb67429ae415604d74a230151b6a7418c9';
const dailyHash = '32975fdd58a58b4d7e7464cb156e5e1de53f5cba76a0a0cfe100f85b92b5757b';

function load(root, file, expected) {
  const bytes = readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n');
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('Unreviewed or incomplete edition');
  return JSON.parse(bytes);
}

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) throw Error('Invalid date');
  return value;
}

// Consult the files anew for each call. Withdrawal of either file stops serving
// the entire edition, including any remaining pages from a previous query.
export function prices({ category = 'chromebook', from = '2025-04-02', through = '2026-11-01',
  offset = 0, limit = 25, audit = false, basis = 'lowest-advertised-product-day' } = {}, root = import.meta.url) {
  const source = load(root, 'source.json', sourceHash);
  const { revision, series, input } = load(root, 'daily.json', dailyHash);
  if (revision !== source.revision || basis !== source.basis || !['chromebook', 'headset'].includes(category) ||
      day(from) > day(through) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100 || typeof audit !== 'boolean') throw Error('Invalid series query');
  const key = series.find(item => item.category === category);
  const publicSeries = key.flag !== 'quarantined-identity';
  const observations = publicSeries || audit ? key.days.filter(([date]) => date >= from && date <= through) : [];
  const rows = observations.slice(offset, offset + limit).map(([day, cents, shopLabel]) => ({ day, cents, shopLabel }));
  const retained = series.reduce((n, item) => n + item.days.length, 0);
  return {
    source, file: source.original + '/blob/' + revision + '/daily_prices.csv',
    id: key.id, label: key.label, category, flag: key.flag, comparable: false,
    coverage: { input, retained, excluded: input - retained, quarantined: series[1].days.length,
      first: key.days[0][0], last: key.days.at(-1)[0], dates: key.days.length,
      gaps: 1 + (Date.parse(key.days.at(-1)[0]) - Date.parse(key.days[0][0])) / 86400000 - key.days.length },
    total: observations.length, rows, next: offset + limit < observations.length ? offset + limit : null,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [category, from, through, position = '0', mode, ...extra] = process.argv.slice(2);
  if (extra.length || !/^\d+$/.test(position) || (mode && mode !== '--audit')) throw Error('Invalid series arguments');
  console.log(JSON.stringify(prices({ category, from, through, offset: Number(position), audit: mode === '--audit' })));
}
