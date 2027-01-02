import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { retailAllowed } from '@pc-scout/providers';
import { read } from '../../market/catalog/download.js';

export const publisher = 'https://getdeploying.com';
const license = 'https://creativecommons.org/licenses/by/4.0/';
const unit = 'USD per GPU per hour';
const models = publisher + '/dataset/gpu-models';
const prices = publisher + '/dataset/gpu-prices';
export const sources = {
  models: { name: 'GPU models and specifications', page: models, url: models + '/gpu-models.json' },
  prices: { name: 'GPU rental price history', page: prices, url: prices + '/weekly.json' },
};
export const credit = {
  author: 'GetDeploying', link: publisher + '/gpus', license: 'CC BY 4.0', licenseUrl: license, sources,
  changes: 'Validated, compressed and filtered by PC Scout. Estimates only. The latest week can change.',
};
export const billingTypes = ['RESERVATION', 'ON_DEMAND', 'SPOT', 'CUSTOM', 'RESERVATION_12_MONTH', 'ON_DEMAND_MINUTE'];
export const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const decode = (data: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(data);

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error('GPU publication rejected · ' + reason);
}
const text = (s: unknown, length = 140) => typeof s === 'string' && s.length <= length &&
  !!s.trim() && !/[\x00-\x1f<>]/.test(s);
const positive = (n: unknown): n is number => typeof n === 'number' && n > 0 && n <= 1e9;
const integer = (n: unknown): n is number => positive(n) && Number.isSafeInteger(n);
const nullable = (valid: (x: unknown) => boolean) => (x: unknown) => x === null || valid(x);
const date = (s: string) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
function fields(row: object, keys: string) {
  const all = keys.split(' ');
  check(row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).length === all.length &&
    all.every(k => Object.hasOwn(row, k)), 'schema');
}

export interface Variant {
  gpu_slug: string; name: string; vendor: string; release_date: string; form_factor: string | null;
  memory: { capacity_gb: number; type: string | null; bandwidth_gbps: number; bus_bits: number | null; ecc: boolean | null };
  interconnect: Record<string, number | null>; compute: Record<string, Record<string, number>>;
  silicon: { architecture: string; process: string | null; transistors_b: number | null;
    shader_cores: number | null; matrix_cores: number | null; compute_units: number | null };
  power: { tdp_w: number | null; cooling: string | null }; platform: Record<string, number | null>;
  market_class: string; supported_precisions: string[]; datasheet_url: string | null;
}
export interface Rate {
  gpu_slug: string; date: string; billing_type: string; reservation_months: number | null;
  min_price: number; max_price: number; median_price: number; provider_median_price: number;
  provider_count: number; offering_count: number;
}
type Meta = { attribution: string; license: string; models: number };
export interface Header { date: string; rows: number; sha256: string }
export interface Edition {
  collectedAt: number;
  models: { header: Header; meta: Meta & { rows: number; updated: string }; data: Variant[] };
  prices: { header: Header; meta: Meta & { disclaimer: string; unit: string; providers: number; first_week: string;
    latest_week: string; tracked_since: string; last_snapshot: string }; data: Rate[] };
}

function variant(r: Variant) {
  fields(r, 'gpu_slug name vendor release_date form_factor memory interconnect compute silicon power platform market_class supported_precisions datasheet_url');
  check(typeof r.gpu_slug === 'string' && /^[a-z0-9-]{1,100}$/.test(r.gpu_slug) && text(r.name) && text(r.vendor) &&
    date(r.release_date) && nullable(text)(r.form_factor) && text(r.market_class) &&
    Array.isArray(r.supported_precisions) && r.supported_precisions.length <= 30 &&
    r.supported_precisions.every(s => typeof s === 'string' && /^[A-Z0-9]{1,16}$/.test(s)), 'model');
  if (r.datasheet_url !== null) {
    check(text(r.datasheet_url, 500), 'citation');
    const link = new URL(r.datasheet_url);
    check(link.protocol === 'https:' && !link.username && !link.password && !link.search && !link.port, 'citation');
  }
  fields(r.memory, 'capacity_gb type bandwidth_gbps bus_bits ecc');
  fields(r.interconnect, 'gpu_to_gpu_gbps pcie_gen pcie_lanes');
  fields(r.silicon, 'architecture process transistors_b shader_cores matrix_cores compute_units');
  fields(r.power, 'tdp_w cooling');
  fields(r.platform, 'mig_instances partitions');
  const m = r.memory, s = r.silicon;
  check(integer(m.capacity_gb) && nullable(text)(m.type) && positive(m.bandwidth_gbps) &&
    (m.ecc === null || typeof m.ecc === 'boolean') && text(s.architecture) && nullable(text)(s.process) &&
    nullable(positive)(s.transistors_b) && nullable(text)(r.power.cooling) &&
    [m.bus_bits, s.shader_cores, s.matrix_cores, s.compute_units, r.power.tdp_w,
      ...Object.values(r.interconnect), ...Object.values(r.platform)].every(nullable(integer)), 'hardware units');
  check(r.compute && typeof r.compute === 'object' && !Array.isArray(r.compute), 'throughput');
  for (const [precision, v] of Object.entries(r.compute)) {
    check(['fp4', 'fp8', 'fp16', 'fp32', 'fp64', 'int8'].includes(precision), 'precision');
    const suffix = precision === 'int8' ? 'tops' : 'tflops';
    fields(v, 'dense_' + suffix + (Object.hasOwn(v, 'sparse_' + suffix) ? ' sparse_' + suffix : ''));
    check(Object.values(v).every(positive), 'throughput units');
  }
}

// A100 PCIe and SXM each have two memory sizes. The weekly table has no
// form factor or capacity, so it must never be expanded per variant.
export const variantKey = (r: Variant) => JSON.stringify([r.gpu_slug, r.form_factor, r.memory.capacity_gb]);
export const rateKey = (r: Rate) => JSON.stringify([r.gpu_slug, r.date, r.billing_type, r.reservation_months]);
export function validate(edition: Edition) {
  const { models, prices, collectedAt } = edition;
  const mm = models.meta, pm = prices.meta;
  const day = new Date(collectedAt).toISOString().slice(0, 10);
  fields(mm, 'attribution license models rows updated');
  fields(pm, 'attribution license disclaimer unit models providers first_week latest_week tracked_since last_snapshot');
  for (const { header, meta, data } of [models, prices]) {
    check(meta.license === 'CC-BY-4.0' && meta.attribution === 'GetDeploying, ' + credit.link, 'license');
    check(date(header.date) && header.date <= day && /^[a-f0-9]{64}$/.test(header.sha256) &&
      Array.isArray(data) && integer(header.rows) && data.length === header.rows, 'incomplete edition');
  }
  check(mm.rows === models.data.length && mm.rows <= 2000 && mm.updated === models.header.date, 'model count');
  check(pm.unit === unit && integer(pm.providers) && text(pm.disclaimer, 600) && prices.data.length <= 60_000 &&
    pm.last_snapshot === prices.header.date && [pm.tracked_since, pm.first_week, pm.latest_week].every(date) &&
    pm.tracked_since <= pm.first_week && pm.first_week <= pm.latest_week && pm.latest_week <= pm.last_snapshot &&
    collectedAt - Date.parse(pm.last_snapshot) < 8 * 86400000 &&
    Date.parse(pm.last_snapshot) - Date.parse(pm.latest_week) < 7 * 86400000, 'rental unit or edition date');
  const slugs = new Map<string, string>(), variants = new Set<string>(), keys = new Set<string>();
  const rentalModels = new Set<string>(), weeks = new Set<string>(), modelWeeks = new Set<string>();
  const billing: Record<string, number> = {};
  for (const r of models.data) {
    variant(r);
    const identity = JSON.stringify([r.name, r.vendor]);
    const key = variantKey(r);
    check(!variants.has(key) && (!slugs.has(r.gpu_slug) || slugs.get(r.gpu_slug) === identity), 'model identity');
    slugs.set(r.gpu_slug, identity);
    variants.add(key);
  }
  for (const r of prices.data) {
    fields(r, 'gpu_slug date billing_type reservation_months min_price max_price median_price provider_median_price provider_count offering_count');
    check(slugs.has(r.gpu_slug) && date(r.date) && new Date(r.date).getUTCDay() === 1 &&
      r.date >= pm.first_week && r.date <= pm.latest_week, 'model-week');
    check(billingTypes.includes(r.billing_type) && (r.reservation_months === null ||
      (r.billing_type === 'RESERVATION' && integer(r.reservation_months) && r.reservation_months <= 120)), 'commitment');
    check(integer(r.provider_count) && integer(r.offering_count) && r.provider_count <= pm.providers &&
      r.provider_count <= r.offering_count && positive(r.min_price) && positive(r.max_price) &&
      [r.median_price, r.provider_median_price].every(n => positive(n) && r.min_price <= n && n <= r.max_price), 'rental range');
    const key = rateKey(r);
    check(!keys.has(key), 'duplicate rental key');
    keys.add(key);
    rentalModels.add(r.gpu_slug);
    weeks.add(r.date);
    modelWeeks.add(r.gpu_slug + '/' + r.date);
    billing[r.billing_type] = (billing[r.billing_type] ?? 0) + 1;
  }
  check(slugs.size === mm.models && rentalModels.size === pm.models &&
    weeks.has(pm.first_week) && weeks.has(pm.latest_week), 'incomplete models or dates');
  return { models: slugs.size, variants: variants.size, rentalModels: rentalModels.size,
    modelWeeks: modelWeeks.size, weeks: weeks.size, rates: keys.size, billing,
    missingFormFactors: models.data.filter(r => r.form_factor === null).length,
    unspecifiedReservationTerms: prices.data.filter(r => r.billing_type === 'RESERVATION' && r.reservation_months === null).length };
}

// Verify the exact dataset's JSON distribution before contacting either feed.
// Cross-check the UI count as the weekly file itself lacks a row count.
export function metadata(html: string, source: typeof sources.models) {
  const entries = [...html.matchAll(/<script type="application\/ld\+json">([^<]{1,32768})<\/script>/g)]
    .flatMap(m => JSON.parse(m[1]!)['@graph'] ?? []).filter(d => d?.['@type'] === 'Dataset');
  const counts = [...html.matchAll(/gpu_slug<\/code> \(([0-9,]{1,8}) rows\)\./g)];
  const [d] = entries;
  check(entries.length === 1 && d.url === source.page && d.name === source.name && d.license === license &&
    d.creator?.name === 'GetDeploying' && d.isAccessibleForFree === true && date(d.dateModified) &&
    Array.isArray(d.distribution) && d.distribution.filter((x: { encodingFormat: string; contentUrl: string }) =>
      x.encodingFormat === 'application/json' && x.contentUrl === source.url).length === 1, 'publication terms');
  check(counts.length === 1, 'row count');
  const rows = Number(counts[0]![1]!.replaceAll(',', ''));
  check(integer(rows) && rows.toLocaleString('en-US') === counts[0]![1], 'row count');
  return { date: d.dateModified as string, rows };
}

export async function download(request: typeof fetch, signal: AbortSignal, now: () => number,
  wait: () => Promise<void> = () => pause(1500, undefined, { signal })) {
  const policy = decode(await read(request, signal, publisher + '/robots.txt', 'Policy', 'text/plain', 512_000));
  for (const s of Object.values(sources)) {
    check([s.page, s.url].every(url => retailAllowed(policy, new URL(url))), 'robots');
  }
  async function get(url: string, type: string, limit: number) {
    await wait();
    signal.throwIfAborted();
    return read(request, signal, url, 'GetDeploying', type, limit);
  }
  const m = metadata(decode(await get(sources.models.page, 'text/html', 1024_000)), sources.models);
  const p = metadata(decode(await get(sources.prices.page, 'text/html', 1024_000)), sources.prices);
  async function dataset(url: string, header: typeof m, limit: number) {
    const raw = await get(url, 'application/json', limit);
    const data = JSON.parse(decode(raw));
    fields(data, 'meta data');
    return { header: { ...header, sha256: sha(raw) }, meta: data.meta, data: data.data };
  }
  const modelData = await dataset(sources.models.url, m, 1024_000);
  const priceData = await dataset(sources.prices.url, p, 12_000_000);
  const edition = { collectedAt: now(), models: modelData, prices: priceData };
  validate(edition);
  return edition;
}
