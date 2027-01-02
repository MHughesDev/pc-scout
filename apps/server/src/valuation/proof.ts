import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deliveredCost, type Costs } from './cost.js';

export const destinationPattern = /^[A-Z]{2}(?:-[A-Z0-9]{1,12})?$/;

export interface Settlement extends Omit<Costs, 'revision'> {
  revision?: never;
  kind: 'paid_receipt' | 'marketplace_settlement';
  settledMs: number;
  paidMinor: number;
  premium: number | null;
}

export interface Sale {
  observationId: number;
  soldMs: number;
  amount: number;
  currency: string;
  verified: true;
  source: string;
  proof: Settlement & { sha256: string };
}

export type ProofReader = (digest: string) => Buffer;

/** No path or URL from evidence JSON is followed. Only a trusted CLI operator
 * can select the private directory. No receipt bytes enter the database. */
export function localProofs(directory: string): ProofReader {
  let budget = 50_000_000;
  return digest => {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new RangeError('Invalid receipt digest');
    const fd = openSync(join(directory, digest + '.proof'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 1 || stat.size > Math.min(budget, 5_000_000)) {
        throw new RangeError('Invalid or oversized settlement document');
      }
      budget -= stat.size;
      return readFileSync(fd);
    } finally { closeSync(fd); }
  };
}

export function reconciles(sale: Pick<Sale, 'amount' | 'currency' | 'soldMs'>, p: Settlement, now: number) {
  if (!p || typeof p !== 'object' || 'revision' in p || !['paid_receipt', 'marketplace_settlement'].includes(p.kind)
      || !Number.isSafeInteger(p.settledMs) || p.settledMs < sale.soldMs || p.settledMs > now
      || !Number.isSafeInteger(p.paidMinor) || p.paidMinor <= 0 || !Number.isSafeInteger(p.quantity)
      || p.quantity < 1 || p.quantity > 1000 || typeof p.destination !== 'string'
      || !destinationPattern.test(p.destination) || p.premium === undefined
      || (p.shipping !== null && (!p.shipping || p.shipping.min !== p.shipping.max))) {
    return false;
  }
  const cost = deliveredCost(sale.amount, sale.currency, p, sale.currency, sale.soldMs, null, 0);
  return cost.minMinor !== null && cost.minMinor <= p.paidMinor &&
      (cost.totalMinor === null || cost.totalMinor === p.paidMinor);
}

/** The operator attests to the contents. Hashing proves the local document
 * was supplied and prevents the same proof counting against two offers. */
export function checkedSettlement(sale: Sale, now: number, read?: ProofReader): string {
  const p = sale.proof;
  if (!read || !reconciles(sale, p, now) || typeof p.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(p.sha256)) {
    throw new RangeError('Invalid or unreconciled settlement evidence');
  }
  const bytes = read(p.sha256);
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 5_000_000 ||
      createHash('sha256').update(bytes).digest('hex') !== p.sha256) throw new RangeError('Missing or mismatched settlement document');
  // Never persist arbitrary JSON, document names or private contact fields.
  return JSON.stringify({ kind: p.kind, settledMs: p.settledMs, paidMinor: p.paidMinor, quantity: p.quantity,
    destination: p.destination, premium: p.premium, tax: p.tax, duty: p.duty, fees: p.fees,
    shipping: p.shipping && { min: p.shipping.min, max: p.shipping.max } } satisfies Settlement);
}
