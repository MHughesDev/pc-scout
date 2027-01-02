import type { DatabaseSync } from 'node:sqlite';
import { identityOf, type Snapshot } from '../inventory/identity.js';
import { precision } from './cost.js';

export interface StatementLine {
  key: string;
  observationId: number;
  quantity: number;
  unitMinor: number;
  chargesMinor: number;
}

export interface Statement {
  order: string;
  edition: string;
  previous: string | null;
  action: 'settled' | 'refund' | 'cancel' | 'correction';
  currency: string;
  soldMs: number;
  settledMs: number;
  knownMs: number;
  paidMinor: number;
  unallocatedMinor: number;
  verified: true;
  sha256: string;
  lines: StatementLine[];
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw RangeError('Invalid or conflicting statement evidence');
}
const amount = (n: number) => Number.isSafeInteger(n) && n >= 0;
const key = (s: string) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s);
function fields(record: object, allowed: string) {
  valid(record && Object.keys(record).every(k => allowed.split(' ').includes(k)));
}

/** Stage complete, redacted order states. Quantities are whole listings
 * remaining after the event. A multi-item order cannot imply any unit price. */
export function stageStatement(db: DatabaseSync, s: Statement, now: number) {
  fields(s, 'order edition previous action currency soldMs settledMs knownMs paidMinor unallocatedMinor verified sha256 lines');
  valid(s.verified === true && key(s.order) && key(s.edition) && (s.previous === null || key(s.previous)) &&
    s.previous !== s.edition && ['settled', 'refund', 'cancel', 'correction'].includes(s.action) &&
    (s.previous === null) === (s.action === 'settled') && precision(s.currency) !== null &&
    typeof s.sha256 === 'string' && /^[0-9a-f]{64}$/.test(s.sha256) && amount(s.soldMs) &&
    amount(s.settledMs) && amount(s.knownMs) && s.soldMs <= s.settledMs && s.settledMs <= s.knownMs &&
    s.knownMs <= now && amount(s.paidMinor) && amount(s.unallocatedMinor) &&
    Array.isArray(s.lines) && s.lines.length && s.lines.length <= 100);
  const seen = new Set<string>();
  let total = BigInt(s.unallocatedMinor);
  const lookup = db.prepare('SELECT snapshot,observed_ms,currency,amount FROM observations WHERE id=?');
  for (const l of s.lines) {
    fields(l, 'key observationId quantity unitMinor chargesMinor');
    valid(key(l.key) && !seen.has(l.key) && amount(l.observationId) && l.observationId > 0 &&
      amount(l.quantity) && l.quantity <= 1000 && amount(l.unitMinor) && l.unitMinor > 0 && amount(l.chargesMinor) &&
      (l.quantity || !l.chargesMinor) && (s.action !== 'settled' || l.quantity) && (s.action !== 'cancel' || !l.quantity));
    seen.add(l.key);
    const row = lookup.get(l.observationId);
    valid(row && Number(row.observed_ms) <= s.soldMs && row.currency === s.currency);
    const data = JSON.parse(String(row.snapshot)) as Snapshot;
    valid(data?.price?.currency === s.currency && data.price.amount === row.amount && data.listingType !== 'wanted' &&
      !identityOf(data).problem);
    total += BigInt(l.unitMinor) * BigInt(l.quantity) + BigInt(l.chargesMinor);
  }
  valid(total === BigInt(s.paidMinor) && (s.action !== 'cancel' || !s.paidMinor));
}
