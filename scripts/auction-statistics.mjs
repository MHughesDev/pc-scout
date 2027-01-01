// PC-59. Offline transformation of two explicitly licensed BidProwl research files.
// Neither the server nor this command contacts a listing, search API or seller.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const published = 'https://bidprowl.com/research';
const license = 'https://creativecommons.org/licenses/by/4.0/';
const indexes = {
  'price-index': 'category,state,month,sold_count,p25_cents,median_cents,p75_cents',
  'sold-items': 'item,month,sold_count,median_cents,average_cents',
};
const include = new Set([
  'chromebook', 'cisco-equipment', 'computer-monitor', 'computer-server',
  'dell-latitude', 'dell-optiplex', 'hp-laptop', 'macbook',
]);
const states = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ ' +
  'NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP').split(' '));
const max = 1_000_000;

function check(condition, reason) {
  if (!condition) throw new Error('Invalid BidProwl research input. ' + reason);
}

function readTable(name, input, day) {
  const regional = name === 'price-index';
  const { csv, headers } = input;
  check(Buffer.isBuffer(csv) && csv.length > 0 && csv.length <= max, 'Size');
  // A CONNECT proxy may prepend headers. Validate only the final response.
  const last = headers.trim().split(/\r?\n\r?\n/).at(-1).split(/\r?\n/);
  check(/^HTTP\/[\d.]+ 200(?: |$)/.test(last[0]), 'Status');
  function header(key) {
    const lines = last.filter(line => line.toLowerCase().startsWith(key + ':'));
    return lines.length === 1 ? lines[0].slice(key.length + 1).trim() : undefined;
  }
  check(header('x-license') === 'CC BY 4.0 (' + license + ')', 'License changed or missing');
  check(header('content-type')?.split(';')[0] === 'text/csv' &&
    header('content-disposition') === 'attachment; filename="bidprowl-' + name + '.csv"', 'Unexpected file');
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(csv).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  check(lines.shift() === indexes[name] && lines.length > 0 && lines.length <= 20_000, 'Schema or row count');
  const seen = new Set();
  const cells = [];
  for (const line of lines) {
    // Only unquoted slugs, codes, YYYY-MM and positive integer fields are allowed.
    const values = line.split(',');
    check(values.length === (regional ? 7 : 5), 'Column count');
    const label = values.shift();
    check(/^[a-z0-9][a-z0-9-]{0,79}$/.test(label), 'Label');
    const state = regional ? values.shift() : '';
    check(!state || states.has(state), 'Region');
    const month = values.shift();
    check(/^20\d\d-(?:0[1-9]|1[0-2])$/.test(month) && month <= day.slice(0, 7), 'Month');
    const key = [label, state, month].join('/');
    check(!seen.has(key), 'Repeated cell');
    seen.add(key);
    check(values.every(value => /^[1-9]\d{0,11}$/.test(value)), 'Counts and cents must be positive integers');
    if (regional) {
      const [count, p25, median, p75] = values.map(Number);
      check(p25 <= median && median <= p75, 'Unordered percentiles');
      if (label === 'electronics') cells.push({ state: state || null, month, count, p25, median, p75 });
    } else if (include.has(label)) {
      const [count, median, average] = values.map(Number);
      cells.push({ item: label, month, count, median, average });
    }
  }
  check(cells.length > 0, 'No matching statistics');
  return {
    url: published + '/datasets/' + name + '.csv', sha256: createHash('sha256').update(csv).digest('hex'),
    rows: lines.length, excluded: lines.length - cells.length, cells,
  };
}

export function statistics(index, items, captured) {
  check(/^20\d\d-\d\d-\d\d$/.test(captured) && Number.isFinite(Date.parse(captured)) &&
    new Date(captured).toISOString().slice(0, 10) === captured &&
    captured <= new Date().toISOString().slice(0, 10), 'Capture date');
  return {
    attribution: 'BidProwl · US government surplus price index and tracked items · filtered and reformatted by PC Scout',
    published, license, captured, units: 'USD cents',
    electronics: readTable('price-index', index, captured), families: readTable('sold-items', items, captured),
  };
}

function local(dir, name) {
  const read = (ext, limit) => {
    const file = join(dir, name + '.' + ext);
    const info = statSync(file);
    check(info.isFile() && info.size <= limit, 'File exceeds size limit');
    return readFileSync(file);
  };
  return { csv: read('csv', max), headers: read('headers', 32_000).toString('utf8') };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [mode, dir, captured, ...extra] = process.argv.slice(2);
  if (!['--preview', '--check'].includes(mode) || !dir || !captured || extra.length) {
    throw new Error('Usage: node scripts/auction-statistics.mjs --preview|--check <input folder> <YYYY-MM-DD>');
  }
  const data = statistics(local(dir, 'price-index'), local(dir, 'sold-items'), captured);
  const output = JSON.stringify(data, null, 2) + '\n';
  if (mode === '--preview') process.stdout.write(output);
  else {
    const asset = new URL('../apps/web/src/data/bidprowl-statistics.json', import.meta.url);
    check(output === readFileSync(asset, 'utf8').replaceAll('\r\n', '\n'), 'Bundle does not match');
    console.log(JSON.stringify({ captured, electronics: data.electronics.cells.length, families: data.families.cells.length }));
  }
}
