import { identifier, instant, scope } from './scope.js';

function signal(value: unknown) {
  return value === true || value === false || value === null;
}

function evidence(raw: unknown, context: ReturnType<typeof scope>, now: number) {
  const r = raw as Record<string, unknown>;
  if (!r || !identifier(r.branch) || !context.branches.has(r.branch) || r.selectedBranch !== r.branch ||
      !identifier(r.item) || instant(r.observedAt) !== context.observed ||
      !signal(r.inStock) || !signal(r.pickup) || !signal(r.ship)) return;
  const quantity = r.quantity ?? null;
  const distance = r.distanceKm ?? null;
  if (quantity !== null && (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 0 ||
      (r.inStock !== null && r.inStock !== (quantity > 0)))) return;
  if (distance !== null && (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0)) return;
  let window = null;
  if (r.from != null || r.to != null) {
    const from = instant(r.from);
    const to = instant(r.to);
    if (r.pickup !== true || !(from < to && to > now)) return;
    window = { from, to };
  }
  return { item: r.item, branch: r.branch, local: r.inStock ?? (quantity === null ? null : quantity > 0),
    quantity, pickup: r.pickup, ship: r.ship, distanceKm: distance, window };
}

type Row = NonNullable<ReturnType<typeof evidence>>;

/** One seller and observation instant per document. An absent row is never a removal. */
export function compareBranches(input: unknown, radiusKm?: number, now = Date.now()) {
  if (radiusKm !== undefined && (!Number.isFinite(radiusKm) || radiusKm < 0)) throw Error('Invalid radius');
  const context = scope(input, now);
  const keyed = new Map<string, Row | null>();
  let rejected = 0, duplicates = 0, conflicts = 0;
  for (const raw of context.rows) {
    const row = evidence(raw, context, now);
    if (!row) { rejected++; continue; }
    const key = row.branch + ':' + row.item;
    const previous = keyed.get(key);
    if (previous === undefined) keyed.set(key, row);
    else if (previous === null) rejected++;
    else if (JSON.stringify(previous) === JSON.stringify(row)) duplicates++;
    else {
      conflicts++;
      rejected += 2;
      keyed.set(key, null);
    }
  }
  const rows = [...keyed.values()].filter((r): r is Row => !!r);
  const online = new Map<string, boolean>();
  const disputed = new Set<string>();
  for (const row of rows) {
    if (row.ship === null) continue;
    if (online.has(row.item) && online.get(row.item) !== row.ship) disputed.add(row.item);
    online.set(row.item, row.ship);
  }
  for (const item of disputed) online.delete(item);
  const pickups = rows.filter(r => r.pickup === true);
  const nearby = pickups.filter(r => radiusKm !== undefined && r.distanceKm !== null && r.distanceKm <= radiusKm);
  const counts = {
    input: context.rows.length, accepted: rows.length, duplicates, rejected, branchConflicts: conflicts,
    branches: new Set(rows.map(r => r.branch)).size, knownLocalStock: rows.filter(r => r.local !== null).length,
    pickupOptions: pickups.length, pickupOnlyItems: new Set(pickups.filter(r => online.get(r.item) === false).map(r => r.item)).size,
    windows: pickups.filter(r => r.window).length, missingDistances: pickups.filter(r => r.distanceKm === null).length,
    radiusMatches: radiusKm === undefined ? null : nearby.length,
    shippedItems: [...online.values()].filter(Boolean).length, shippingConflicts: disputed.size,
  };
  return { source: context.source, observed: context.observed, counts, rows, nearby, disputed };
}
