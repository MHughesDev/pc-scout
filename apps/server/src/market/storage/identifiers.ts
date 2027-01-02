import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { retailAllowed } from '@pc-scout/providers';
import { read } from '../catalog/download.js';
import { exclusive } from '../catalog/store.js';
import { runDaily, type DailyOptions } from '../daily-refresh.js';
import { dailyStatus } from '../daily-state.js';
import { page, sha, type Evidence } from './release.js';
import { loadStorage, storageFolder } from './store.js';

const feed = page + '1tb-prices.json';
const license = 'https://creativecommons.org/licenses/by/4.0/';
const baseDay = '2027-01-01';
const limit = 2 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });

// Keep only merchant-specific item tokens. Neither links nor query strings are
// stored or followed. A family page without a selected SKU is insufficient.
const formats = new Map<string, [string, RegExp]>([
  ['Amazon', ['www.amazon.com', /^\/dp\/([A-Z0-9]{10})$/]],
  ['Walmart', ['www.walmart.com', /^\/ip\/(\d{5,16})$/]],
  ['Best Buy', ['www.bestbuy.com', /^\/(?:site\/[\w.-]+\/|product\/[\w.-]+\/[A-Z0-9]{10}\/sku\/)(\d{5,10})(?:\.p)?$/]],
  ['B&H Photo', ['www.bhphotovideo.com', /^\/c\/product\/(\d{4,10})-REG\/[\w.-]+\.html$/]],
  ['Newegg', ['www.newegg.com', /^\/[\w.-]+\/p\/(N82E\d{10,14})$/]],
  ['Adorama', ['www.adorama.com', /^\/[\w.-]+\/p\/([a-z0-9]{5,24})$/]],
  ['Target', ['www.target.com', /^\/p\/[\w.-]+\/-\/(A-\d{6,12})$/]],
  ['Samsung', ['www.samsung.com', /^\/us\/memory-storage\/[\w.-]+\/[\w.-]+-sku-([a-z0-9-]{6,32})\/$/]],
]);

export function itemToken(seller: string, value: unknown) {
  const format = formats.get(seller);
  if (!format || typeof value !== 'string' || value.length > 2048) return;
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.origin !== 'https://' + format[0] || url.username || url.password || url.hash) return;
  const token = format[1].exec(url.pathname)?.[1];
  if (!token) return;
  for (const [key, value] of url.searchParams) {
    if (seller === 'Best Buy' && key === 'skuId' && value === token) continue;
    if (!['tag', 'loc', 'sb_share_source', 'ref', 'CPNG', 'TCID', 'AFID', 'adgroup'].includes(key)) return;
  }
  return token;
}

interface Identifiers {
  source: string; license: string; published: string; collected: number; count: number;
  sampleDigest: string; tokens: [number, string, string][];
}

function check(value: unknown): asserts value {
  if (!value) throw new Error('Invalid, conflicting or incomplete storage identifiers');
}

const digest = (rows: Evidence[]) => sha(Buffer.from(JSON.stringify(rows)));
const key = (row: Evidence) => JSON.stringify([row.category, row.name, row.gb, row.cents, row.unitCents, row.unit, row.seller]);

/** Reconcile directly with accepted CSV rows. Never infer an identifier for
 * another date, seller, amount, shortened title or different kit. */
export function reconcile(input: unknown, book: ReturnType<typeof loadStorage>, collected: number): Identifiers {
  const data = input as Record<string, unknown>;
  check(data?.url === page && data.license === 'CC BY 4.0' && data.license_url === license &&
    data.name === '1TB.us storage price per terabyte index' && data.updated === book.meta.published &&
    data.scope === 'New retail listings from known US retailers only. No used or marketplace listings.' &&
    data.unit_note === 'price_per_unit_usd is USD per TB (decimal) for storage and USD per GB for RAM; price_usd includes listed shipping, not tax.' &&
    Array.isArray(data.items) && data.items.length === data.rows && data.rows === book.latestCount && data.items.length <= 5000 &&
    Number.isSafeInteger(collected) && Date.parse(book.meta.published) <= collected);
  const rows = book.rows.filter(row => row.date === book.meta.through);
  const pending = new Map(rows.map((row, index) => [key(row), index]));
  const tokens: Identifiers['tokens'] = [];
  const multiple = new Set<number>();
  for (const item of data.items) {
    check(item?.last_checked === data.updated && typeof item.price_usd === 'number' && typeof item.price_per_unit_usd === 'number');
    const cents = Math.round(item.price_usd * 100), unitCents = Math.round(item.price_per_unit_usd * 100);
    check(cents / 100 === item.price_usd && unitCents / 100 === item.price_per_unit_usd);
    const id = key({ category: item.category, date: book.meta.through, name: item.name, seller: item.seller,
      gb: item.capacity_gb, unit: item.unit, cents, unitCents });
    const index = pending.get(id);
    if (index === undefined) continue;
    // Two shortened, byte-identical CSV rows may point to different
    // variants in JSON. Neither can identify the single accepted title.
    if (index < 0) { multiple.add(-index - 1); continue; }
    pending.set(id, -index - 1);
    const token = itemToken(item.seller, item.url);
    if (token) tokens.push([index, item.seller, token]);
  }
  check(tokens.length && [...pending.values()].every(index => index < 0));
  tokens.sort((a, b) => a[0] - b[0]);
  return { source: feed, license, published: book.meta.published, collected, count: data.items.length,
    sampleDigest: digest(rows), tokens: tokens.filter(([index]) => !multiple.has(index)) };
}

function stored(folder: string | null, day: string): Identifiers | undefined {
  check(/^\d{4}-\d\d-\d\d$/.test(day));
  if (day !== baseDay && !folder) return;
  const file = day === baseDay ? new URL('./ids-2027-01-01.json', import.meta.url) : join(folder!, 'ids-' + day + '.json');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  check(stat.isFile() && stat.size <= limit);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function identifiers(folder: string | null, day: string, rows: Evidence[]) {
  const data = stored(folder, day);
  return data && assignment(data, day, rows, Date.now());
}

function assignment(data: Identifiers, day: string, rows: Evidence[], now: number) {
  check(data.source === feed && data.license === license && data.sampleDigest === digest(rows) &&
    data.published.startsWith(day + 'T') && Date.parse(data.published) <= data.collected &&
    Number.isSafeInteger(data.collected) && data.collected <= now && Array.isArray(data.tokens) &&
    data.tokens.length <= rows.length && Number.isSafeInteger(data.count) && data.count >= rows.length);
  const groups = new Map<string, Evidence[]>();
  const byRow = new Map<Evidence, { token: string; shared: boolean }>();
  for (const [index, seller, token] of data.tokens) {
    const row = rows[index];
    check(Number.isInteger(index) && row && row.seller === seller && formats.has(seller) && !byRow.has(row)
      && typeof token === 'string' && /^[A-Za-z0-9-]{4,32}$/.test(token));
    const id = seller + '/' + token;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
    byRow.set(row, { token, shared: false });
  }
  const distinct = groups.size;
  let conflicting = 0;
  for (const group of groups.values()) {
    if (group.length === 1) continue;
    const conflict = new Set(group.map(row => JSON.stringify([row.category, row.gb, row.cents]))).size > 1;
    if (conflict) conflicting++;
    for (const row of group) {
      if (conflict) byRow.delete(row);
      else byRow.get(row)!.shared = true;
    }
  }
  return { byRow, coverage: { source: feed, checked: data.published, collected: data.collected, matched: rows.length,
    identified: byRow.size, distinct: distinct - conflicting, conflicting } };
}

const utc = (at: number) => new Date(at).toISOString().slice(0, 10);
const idFolder = (folder: string) => join(folder, 'identifiers');

export function identifierSchedule(root: string | null | undefined, now: number) {
  const folder = root === null ? null : storageFolder(root);
  return dailyStatus(folder && idFolder(folder), now, folder);
}

/** A network-free status read. An absent edition has no measured yield.
 * Never substitute a different day to fill a gap in seller identifiers. */
export function identifierStatus(root?: string | null, now = Date.now()) {
  const folder = root === null ? null : storageFolder(root);
  const status = identifierSchedule(root, now);
  const book = loadStorage(folder);
  const day = book.meta.through;
  const rows = book.rows.filter(row => row.date === day);
  const data = stored(folder, day);
  if (data) check(data.published === book.meta.published && data.count === book.latestCount);
  const coverage = data && assignment(data, day, rows, now).coverage;
  const ready = day === utc(now);
  return { ...status, day, ready, due: ready && status.next <= now, eligible: rows.length,
    collected: coverage?.collected ?? null, published: coverage?.checked ?? null,
    resolved: coverage?.identified ?? null, withheld: coverage ? rows.length - coverage.identified : null,
    distinct: coverage?.distinct ?? null, conflicting: coverage?.conflicting ?? null };
}

async function capture(folder: string, options: DailyOptions) {
  options.signal?.throwIfAborted();
  const at = (options.now ?? Date.now)();
  const book = loadStorage(folder);
  const day = book.meta.through;
  // The JSON publication is overwritten daily. Poll locally for the matching
  // series before reserving the only network attempt for this UTC date.
  if (day !== utc(at)) return { status: 'skipped' as const, reason: 'Waiting for today’s storage CSV' };

  return runDaily(idFolder(folder), options, async (request, now, guard) => {
    const signal = AbortSignal.timeout(30_000);
    const policy = decoder.decode(await read(request, signal, 'https://1tb.us/robots.txt', 'Robots', 'text/plain', 512 * 1024));
    if (!retailAllowed(policy, new URL(feed))) throw new Error('Storage identifier policy refused');
    const bytes = await read(request, signal, feed, 'Identifiers', 'application/json', limit);
    const data = reconcile(JSON.parse(decoder.decode(bytes)), book, now());
    const rows = book.rows.filter(row => row.date === day);
    const { identified, distinct, conflicting } = assignment(data, day, rows, now()).coverage;

    return exclusive(idFolder(folder), db => {
      guard(db);
      check(utc(now()) === day);
      const prior = stored(folder, day);
      if (prior) {
        assignment(prior, day, rows, now());
        check(JSON.stringify({ ...prior, collected: data.collected }) === JSON.stringify(data));
      } else {
        const temp = join(folder, '.pending-' + randomUUID());
        try {
          writeFileSync(temp, JSON.stringify(data), { flag: 'wx', flush: true, mode: 0o600 });
          guard(db);
          renameSync(temp, join(folder, 'ids-' + day + '.json'));
        } finally { rmSync(temp, { force: true }); }
      }
      return { date: day, day, eligible: rows.length, resolved: identified, distinct, conflicting,
        withheld: rows.length - identified, added: prior ? 0 : identified, installed: !prior };
    });
  }, folder, 'identifiers');
}

/** Explicit headless action. Selection and automatic scheduling belong to
 * the caller. The CLI, worker and headless action share the same lease. */
export function refreshSellerIds(options: DailyOptions = {}) {
  return capture(storageFolder(options.root), options);
}

export async function refreshIdentifiers(folder = storageFolder(), request = fetch) {
  const result = await capture(folder, { request });
  if (result.status === 'skipped') return result;
  return { ...result, verification: result.status, status: result.installed ? 'updated' : 'unchanged',
    tokens: result.resolved };
}
