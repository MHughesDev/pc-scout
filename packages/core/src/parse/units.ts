/**
 * Unit scanning.
 *
 * Listings are full of bare numbers whose meaning depends entirely on what
 * sits next to them: "32GB" is RAM beside DDR4, VRAM beside a GPU name, and
 * capacity beside NVMe. So the parser first extracts every quantity with its
 * character offset, then classifies each one by its neighbourhood.
 */

export type UnitKind = 'capacity' | 'watt' | 'clock' | 'freq' | 'length' | 'inch' | 'count' | 'latency' | 'currency';

export interface Quantity {
  kind: UnitKind;
  /** Normalized: capacity in GB, clock in MHz/MT_s, length in mm, watt in W. */
  value: number;
  raw: string;
  index: number;
  end: number;
}

const CAPACITY = /(\d+(?:[.,]\d+)?)\s*(tb|gb|mb|t\b|g\b)(?![a-z])/gi;
const WATT = /(\d{2,4})\s*(?:w|watt|watts)(?![a-z])/gi;
const CLOCK = /(\d{3,5})\s*(?:mhz|mt\/?s)(?![a-z])/gi;
const GHZ = /(\d(?:[.,]\d{1,2})?)\s*ghz(?![a-z])/gi;
const HZ = /(\d{2,3})\s*hz(?![a-z])/gi;
const MM = /(\d{2,4})\s*mm(?![a-z])/gi;
const INCH = /(\d{1,2}(?:[.,]\d)?)\s*(?:"|inch|inches|in\b|”)/gi;
const CAS = /\bcl\s*(\d{1,2})\b/gi;

function num(s: string): number {
  return Number(s.replace(',', '.'));
}

export function scanQuantities(text: string): Quantity[] {
  const out: Quantity[] = [];
  const push = (kind: UnitKind, value: number, m: RegExpExecArray) =>
    out.push({ kind, value, raw: m[0], index: m.index, end: m.index + m[0].length });

  let m: RegExpExecArray | null;
  CAPACITY.lastIndex = 0;
  while ((m = CAPACITY.exec(text))) {
    const v = num(m[1]!);
    const unit = m[2]!.toLowerCase();
    const gb = unit.startsWith('t') ? v * 1000 : unit === 'mb' ? v / 1000 : v;
    push('capacity', gb, m);
  }
  for (const [re, kind, scale] of [
    [WATT, 'watt', 1], [CLOCK, 'clock', 1], [HZ, 'freq', 1], [MM, 'length', 1], [CAS, 'latency', 1],
  ] as const) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) push(kind, num(m[1]!) * scale, m);
  }
  GHZ.lastIndex = 0;
  while ((m = GHZ.exec(text))) push('clock', num(m[1]!) * 1000, m);
  INCH.lastIndex = 0;
  while ((m = INCH.exec(text))) push('inch', num(m[1]!), m);

  return out.sort((a, b) => a.index - b.index);
}

/** Text within `window` characters either side of a quantity. */
export function contextOf(text: string, q: Quantity, window = 26): string {
  return text.slice(Math.max(0, q.index - window), Math.min(text.length, q.end + window)).toLowerCase();
}

/** Nearest match of `re` to a quantity, as a distance in characters. */
export function distanceTo(text: string, q: Quantity, re: RegExp): number {
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const rx = new RegExp(re.source, flags);
  let best = Infinity;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text))) {
    const d = m.index > q.end ? m.index - q.end : q.index - (m.index + m[0].length);
    if (d >= 0 && d < best) best = d;
  }
  return best;
}

export const isPowerOfTwoish = (n: number): boolean =>
  [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048].includes(n);

/** Capacities that are plausible as system RAM. */
export const plausibleRam = (gb: number): boolean => gb >= 1 && gb <= 2048 && isPowerOfTwoish(gb);

/** Capacities that are plausible as a storage device. */
export const plausibleStorage = (gb: number): boolean => gb >= 8 && gb <= 200_000;

/** Capacities that are plausible as VRAM. */
export const plausibleVram = (gb: number): boolean => gb >= 1 && gb <= 192 && isPowerOfTwoish(gb);
