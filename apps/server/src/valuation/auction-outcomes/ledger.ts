import { isDeepStrictEqual } from 'node:util';
import { checkedSettlement, type ProofReader, type Sale } from '../proof.js';
import { checked, lotKey, timestamp, type AuctionEvent, type Lot } from './event.js';

export interface LotPayment extends Lot {
  saleRecord: Sale;
  observedMs: number;
  knownMs: number;
  read: ProofReader;
}
function payment(row: LotPayment, event: AuctionEvent, through: number) {
  const sale = row.saleRecord;
  if (event.kind !== 'settlement' || sale.observationId !== event.observationId || !sale.verified ||
      lotKey(row) !== lotKey(event) || !timestamp(row.knownMs) || row.knownMs > through ||
      !timestamp(row.observedMs) || !timestamp(sale.soldMs) || row.observedMs > sale.soldMs ||
      row.knownMs < event.at || sale.proof?.settledMs !== event.at || sale.proof.quantity !== 1) return null;
  try {
    checkedSettlement(sale, through, row.read);
    return { amount: sale.amount, currency: sale.currency, paidMinor: sale.proof.paidMinor };
  } catch { return null; }
}

function replay(rows: AuctionEvent[], through: number, payments: Map<number, LotPayment>) {
  let status = 'unknown', deadline: number | null = null, reserve: boolean | null = null;
  let closing = null as { amount: number; currency: string } | null;
  let paid = null as ReturnType<typeof payment>;
  let conflict = false;
  const transitions: Record<string, number> = {};
  for (const e of rows) {
    transitions[e.kind] = (transitions[e.kind] ?? 0) + 1;
    const ended = ['cancelled', 'withdrawn', 'relisted'].includes(status);
    switch (e.kind) {
      case 'deadline': case 'extension':
        if (ended || closing || paid || (e.kind === 'extension' && deadline !== null && e.deadline <= deadline)) conflict = true;
        deadline = e.deadline;
        status = deadline > through ? 'scheduled' : 'deadline_passed';
        break;
      case 'opening': case 'bid': break;
      case 'reserve_met': case 'reserve_unmet':
        reserve = e.kind === 'reserve_met';
        break;
      case 'cancelled': case 'withdrawn': case 'relisted':
        status = e.kind; closing = null; paid = null; break;
      case 'closed': case 'no_bids':
        if (ended || paid || closing) conflict = true;
        status = e.kind; break;
      case 'winning_amount':
        if (ended || status === 'no_bids' || reserve === false || closing || paid) conflict = true;
        closing = e.money; status = 'reported_winner'; break;
      case 'settlement': {
        const row = payments.get(e.observationId);
        if (ended || status === 'no_bids' || reserve === false || paid) conflict = true;
        if (row) paid = payment(row, e, through);
        if (paid) status = 'settled';
        break;
      }
    }
  }
  if ((reserve === false && (closing || paid)) || (closing && paid &&
      (closing.amount !== paid.amount || closing.currency !== paid.currency))) conflict = true;
  if (conflict) { status = 'review'; paid = null; closing = null; }
  return { status, deadline, reserve, closing, paid, transitions, timeline: rows };
}

/** Replay the original immutable evidence through a knowledge cutoff. Refuse
 * divergent branches, implicit replacements and ambiguous proof allocation. */
export function auctionLedger(events: readonly AuctionEvent[], through: number, receipts: readonly LotPayment[] = []) {
  if (events.length > 10000 || receipts.length > 2000 || !timestamp(through)) throw RangeError('Invalid replay scope');
  const active = new Map<string, Map<string, AuctionEvent>>();
  const seen = new Map<string, AuctionEvent>();
  let duplicates = 0, corrections = 0, deferred = 0;
  for (const e of events.map(checked).sort((a, b) => a.known - b.known || a.at - b.at || a.id.localeCompare(b.id))) {
    if (e.known > through) { deferred++; continue; }
    const lot = lotKey(e);
    const key = (r: { edition: string; id: string }) => JSON.stringify([lot, r.edition, r.id]);
    const prior = seen.get(key(e));
    if (prior) {
      if (!isDeepStrictEqual(prior, e)) throw Error('Conflicting edition');
      duplicates++; continue;
    }
    const rows = active.get(lot) ?? new Map<string, AuctionEvent>();
    if (e.replaces) {
      const target = rows.get(key(e.replaces));
      if (!target || e.known <= target.known || e.edition === target.edition) throw Error('Invalid correction');
      rows.delete(key(e.replaces));
      corrections++;
    }
    rows.set(key(e), e);
    active.set(lot, rows);
    seen.set(key(e), e);
  }
  const payments = new Map<number, LotPayment>();
  const documents = new Set<string>();
  for (const row of receipts) {
    if (row.knownMs > through) continue;
    const { observationId, proof } = row.saleRecord;
    if (payments.has(observationId) || documents.has(proof.sha256)) throw Error('Conflicting payment allocation');
    payments.set(observationId, row);
    documents.add(proof.sha256);
  }
  const results = [...active.values()].map(rows => replay([...rows.values()]
    .sort((a, b) => a.at - b.at || a.known - b.known || a.id.localeCompare(b.id)), through, payments));
  return { results, duplicates, corrections, deferred, accepted: seen.size,
    closingAmounts: results.filter(r => r.closing).length, substantiatedPayments: results.filter(r => r.paid).length,
    unknownOutcomes: results.filter(r => !r.closing && !r.paid &&
      !['cancelled', 'withdrawn', 'no_bids', 'relisted'].includes(r.status) && r.reserve !== false).length };
}
