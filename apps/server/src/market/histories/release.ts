import { createHash } from 'node:crypto';

export const categories = ['gpu', 'cpu', 'ram', 'ssd', 'hdd', 'minipc', 'oled'] as const;
export type Category = typeof categories[number];
export const host = 'https://techfuelhq.com';
export const license = 'https://creativecommons.org/licenses/by/4.0/';
export const limit = 4 * 1024 * 1024;
export const maxRows = 20_000;
export const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

const columns = {
  gpu: ['vram_gb,msrp_usd,msrp_source', 'premium_pct'],
  cpu: ['socket,cores_threads,msrp_usd,msrp_source', 'premium_pct'],
  ram: ['kit_capacity_gb', 'usd_per_gb'],
  hdd: ['capacity_tb', 'usd_per_tb'],
  ssd: ['capacity_tb', 'usd_per_tb'],
  minipc: ['tier,cpu_soc,config_type,ram_gb,list_price_usd,list_price_source', 'vs_list_pct,usd_per_gb_ram'],
  oled: ['panel_size_in,resolution,refresh_hz,panel_tech,list_price_usd,list_price_source', 'vs_list_pct'],
} as const;
export function source(category: Category) {
  const slug = category === 'minipc' ? 'mini-pc' : category === 'oled' ? 'oled-monitor' : category;
  const metric = category === 'ram' ? 'usd-per-gb' : ['ssd', 'hdd'].includes(category) ? 'usd-per-tb' : 'street-price';
  const [facts, metrics] = columns[category];
  return {
    identifier: 'techfuelhq-' + slug + '-price-index', page: host + '/data/' + slug + '-price-index/',
    csv: host + '/data/' + category + '-price-observations.csv',
    method: category + '-' + metric + '-newegg-affiliate-feed-v',
    header: 'capture_date_utc,product_id,product_label,' + facts + ',title,seller,price_usd,' + metrics + ',verification_status',
  };
}

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error('Invalid price history ' + message);
}
export function isDay(day: string, now: number) {
  return typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) && Date.parse(day) <= now && new Date(day).toISOString().slice(0, 10) === day;
}

type Publication = {
  version: string; through: string; sha256: string; count: number; methods: Map<string, number>;
};

// The publisher also embeds unrelated article metadata and charts. Require the
// precise Dataset and its single matching CSV, never follow a supplied link.
export function publication(category: Category, html: string, now: number): Publication {
  const { identifier, page, csv, method } = source(category);
  const datasets = [...html.matchAll(/<script\s+type=["']?application\/ld\+json["']?\s*>([^<]{1,32768})<\/script>/gi)]
    .map(match => JSON.parse(match[1]!)).filter(m => m?.['@type'] === 'Dataset');
  const data = datasets[0];
  const id = Array.isArray(data?.identifier) ? data.identifier[0] : data?.identifier;
  check(datasets.length === 1 && id === identifier && data.url === page && data.license === license &&
    data.isAccessibleForFree === true && Array.isArray(data.distribution) &&
    data.distribution.filter((d: { contentUrl?: string }) => d?.contentUrl === csv).length === 1 &&
    data.distribution.find((d: { contentUrl?: string }) => d.contentUrl === csv).encodingFormat === 'text/csv',
  'license or distribution');
  const through = data.temporalCoverage?.split('/')[1];
  check(isDay(through, now) && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(data.version), 'release day or version');
  const chunks = html.split('<code>' + new URL(csv).pathname + '</code>', 3);
  const details = chunks.length === 2 &&
    /^\s*\([\d.]+ [KM]?B · ([1-9]\d{0,4}) rows\)<\/span>\s*<code class=["']?v3-dataset-cite__sha["']?>([a-f0-9]{64})<\/code>/.exec(chunks[1]!.slice(0, 512));
  check(details && Number(details[1]) <= maxRows, 'row count or checksum');
  // Only the dated index table links captures to collection regimes. An
  // observation without that link must never inherit the latest method.
  const methods = new Map<string, number>();
  for (const row of html.matchAll(/<tr><th scope=["']?row["']?>(\d{4}-\d\d-\d\d)<\/th><td>\d+ \/ \d+<\/td><td>[^<]{1,40}<\/td><td><code>([^<]{1,100})<\/code>/gi)) {
    const day = row[1]!, label = row[2]!;
    if (!label.startsWith(method)) continue;
    const version = label.slice(method.length);
    check(/^[1-9]\d?$/.test(version) && !methods.has(day) && isDay(day, now) && day <= through, 'dated method');
    methods.set(day, Number(version));
  }
  check(methods.has(through), 'latest method');
  return { version: data.version, through, sha256: details[2]!, count: Number(details[1]), methods };
}

export type Observation = [day: string, group: string, method: number, title: number, cents: number];
export type Series = Omit<Publication, 'methods'> & {
  category: Category; discovery: number; conflicts: number; missingMethod: number; duplicates: number;
  groups: Record<string, string[]>; titles: string[]; rows: Observation[];
};

export const safeText = (s: string, max: number) => typeof s === 'string' && s.length > 0 && s.length <= max &&
  s.trim() === s && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);
export const validId = (id: string) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,90}$/.test(id);

// Unlike the Deal Finder export these records include long source notes and
// an optional dollars-per-GB column, blank on barebones.
function fields(line: string, size: number) {
  const pattern = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy;
  const result: string[] = [];
  for (;;) {
    const token = pattern.exec(line);
    check(token && result.length < size, 'CSV syntax');
    const value = token[1] !== undefined ? token[1].replaceAll('""', '"') : token[2]!;
    check(!value || safeText(value, 1024), 'CSV text');
    result.push(value);
    if (token[3] !== ',') break;
  }
  check(result.length === size, 'column count');
  return result;
}

function conflict(category: Category, title: string, amount: string) {
  if (category === 'ssd' && new Set([...title.toUpperCase().matchAll(/\bSNV\dS\/\d+G\b/g)].map(m => m[0])).size > 1) return true;
  if (category === 'ssd' || category === 'hdd') {
    return [...title.matchAll(/\b(\d+(?:\.\d+)?)\s*TB\b/gi)].some(m => Number(m[1]) !== Number(amount));
  }
  if (category === 'ram') {
    if (/\bDDR[34]\b/i.test(title)) return true;
    for (const match of title.matchAll(/\b(\d+)\s*[×x]\s*(\d+)\s*GB\b/gi)) {
      if (Number(match[1]) * Number(match[2]) !== Number(amount)) return true;
    }
  }
  return false;
}

export function parseSeries(category: Category, bytes: Uint8Array, meta: Publication, now = Date.now()): Series {
  check(bytes.length <= limit && digest(bytes) === meta.sha256, 'checksum or size');
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split(/\r?\n/, maxRows + 3);
  if (lines.at(-1) === '') lines.pop();
  const header = source(category).header;
  check(lines.shift() === header && lines.length === meta.count && meta.count <= maxRows, 'headers or count');
  const columns = header.split(','), titleColumn = columns.indexOf('title');
  const { methods, ...receipt } = meta;
  const series: Series = { category, ...receipt, discovery: 0, conflicts: 0, missingMethod: 0, duplicates: 0,
    groups: Object.create(null), titles: [], rows: [] };
  const titles = new Map<string, number>(), seen = new Map<string, string>(), facts = new Map<string, string>();
  for (const line of lines) {
    const values = fields(line, columns.length);
    const day = values[0]!, id = values[1]!, label = values[2]!, title = values[titleColumn]!;
    const price = values[titleColumn+2]!, status = values.at(-1);
    check(isDay(day, now) && day <= meta.through && validId(id) && safeText(label, 160) &&
      safeText(title, 300) && /^\d{1,6}(?:\.\d{1,2})?$/.test(price) && Number(price) > 0, 'observation');
    if (status === 'discovery_only') { series.discovery++; continue; }
    check(status === 'retailer_feed' && values[titleColumn+1] === 'Newegg listing (seller not stated)', 'feed');
    const key = day + '/' + id;
    if (seen.has(key)) {
      check(seen.get(key) === line, 'conflicting group day');
      series.duplicates++;
      continue;
    }
    seen.set(key, line);
    const method = methods.get(day);
    if (!method) { series.missingMethod++; continue; }
    if (conflict(category, title, values[3]!)) { series.conflicts++; continue; }
    const specs = values.slice(2, titleColumn).filter((_, i) => !/^(?:msrp|list_price)_/.test(columns[i+2]!));
    check(specs.every(s => safeText(s, 160)), 'missing group identity');
    const identity = JSON.stringify(specs);
    check(!facts.has(id) || facts.get(id) === identity, 'reused group');
    facts.set(id, identity);
    series.groups[id] = specs;
    if (!titles.has(title)) titles.set(title, series.titles.push(title) - 1);
    series.rows.push([day, id, method, titles.get(title)!, Math.round(Number(price) * 100)]);
  }
  check(series.rows.some(r => r[0] === meta.through), 'no usable latest prices');
  return series;
}
