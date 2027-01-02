import { mouserSlice, timestamp } from '../../catalog/distribution/access.js';

function units(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function label(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} .+_/#,()-]{0,119}$/u.test(value) && value.trim() === value;
}

// Keep sub-cent component pricing exact without rounding a bulk lot to pennies.
function micros(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,10}(?:\.\d{1,6})?$/.test(value)) return;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
}

function part(input: unknown, observed: number) {
  const data = input as Record<string, unknown>;
  if (!data || !label(data.manufacturer) || !label(data.mpn) || !label(data.packaging) || !label(data.sku) ||
      !units(data.minimum) || !units(data.multiple) || data.minimum % data.multiple ||
      !Array.isArray(data.breaks) || !data.breaks.length || data.breaks.length > 4) return;
  const stock = data.stock ?? null;
  const age = timestamp(data.stockAt);
  if (stock !== null && ((stock !== 0 && !units(stock)) || !(age <= observed))) return;
  if (stock === null && data.stockAt != null) return;
  const leadDays = data.leadDays ?? null;
  if (leadDays !== null && leadDays !== 0 && !units(leadDays)) return;
  const breaks: { from: number; usd: string }[] = [];
  let last = 0;
  for (const tier of data.breaks) {
    if (!units(tier?.from) || tier.from <= last || tier.from < data.minimum || tier.from % data.multiple ||
        !micros(tier.usd)) return;
    breaks.push({ from: tier.from, usd: tier.usd });
    last = tier.from;
  }
  return { manufacturer: data.manufacturer, mpn: data.mpn, packaging: data.packaging, sku: data.sku,
    minimum: data.minimum, multiple: data.multiple, stock, stockAt: stock === null ? null : age, leadDays, breaks };
}

type Part = NonNullable<ReturnType<typeof part>>;

export function previewDistribution(input: unknown, now = Date.now()) {
  const { parts, revision, observed } = mouserSlice(input, now);
  const seen = new Map<string, Part | null>();
  let rejected = 0, duplicates = 0, conflicts = 0;
  for (const value of parts) {
    const item = part(value, observed);
    if (!item) { rejected++; continue; }
    const prior = seen.get(item.sku);
    if (prior === undefined) seen.set(item.sku, item);
    else if (prior === null) rejected++;
    else if (JSON.stringify(prior) === JSON.stringify(item)) duplicates++;
    else { seen.set(item.sku, null); conflicts++; rejected += 2; }
  }
  const rows = [...seen.values()].filter((r): r is Part => r !== null);
  const pairs = new Set(rows.map(r => JSON.stringify([r.manufacturer, r.mpn, r.packaging])));
  return { revision, observed, rows, counts: { input: parts.length, rejected, duplicates, conflicts,
    accepted: rows.length, distinctPackages: pairs.size, breaks: rows.reduce((sum, r) => sum + r.breaks.length, 0) } };
}

// A priced quantity is not a promise of delivery. Never round up an order
// or infer current inventory from a stated lead time.
export function quantityQuote(item: Part, requested: number, now: number, maxAgeMs: number) {
  if (!units(requested) || !units(maxAgeMs) || !Number.isSafeInteger(now)) throw Error('Invalid quote request');
  if (requested < item.minimum || requested % item.multiple) return;
  const tier = item.breaks.findLast(b => b.from <= requested);
  if (!tier) return;
  const total = micros(tier.usd)! * BigInt(requested);
  const ageMs = item.stockAt === null ? null : now - item.stockAt;
  const enough = ageMs === null || ageMs < 0 || ageMs >= maxAgeMs || item.stock === null ? null : item.stock >= requested;
  return { sku: item.sku, requested, from: tier.from, unitUSD: tier.usd,
    totalUSD: String(total / 1_000_000n) + '.' + String(total % 1_000_000n).padStart(6, '0'), ageMs, enough };
}

export function restocks(prior: ReturnType<typeof previewDistribution>, next: ReturnType<typeof previewDistribution>) {
  if (prior.observed >= next.observed || prior.revision === next.revision) throw Error('Expected a later edition');
  const old = new Map(prior.rows.map(row => [row.sku, row]));
  return next.rows.filter(row => {
    const prev = old.get(row.sku);
    return prev && prev.mpn === row.mpn && prev.manufacturer === row.manufacturer && prev.packaging === row.packaging &&
      prev.stock === 0 && prev.stockAt !== null && row.stockAt !== null && row.stockAt > prev.stockAt &&
      row.stockAt > prior.observed && row.stock !== null && row.stock >= row.minimum;
  });
}
