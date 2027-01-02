import { nextId } from './local-ids.js';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './database.js';
import { Specifications } from './specifications.js';
import { conflicts, identityOf, type Identity, type Snapshot } from './identity.js';

export type ApprovedReview = {
  offerId: number; decisionId: number; observationId: number; productId: number; reason: string;
};
export interface CatalogPage { after?: number; limit?: number }

function checked(value: number, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError('Invalid catalog ID or limit');
  return value;
}

function bounds(page: CatalogPage) {
  return [checked(page.after ?? 0, 0), checked(page.limit ?? 30, 1, 100)] as const;
}

interface Evidence {
  identity: Identity;
  candidates: number[];
}

// The key may have been assigned before a variant or lot veto existed.
// Check the retained origin before accepting any new member on that key.
function changedOrigin(product: Identity, snapshot: string) {
  const original = identityOf(JSON.parse(snapshot) as Snapshot);
  return !!original.problem || conflicts(product, original) || original.keys.length !== product.keys.length ||
    original.keys.some(key => !product.keys.includes(key));
}

/** Append-only decisions retain the previous product and observation. Only the
 * active marker changes, and a partial unique index permits one link per offer. */
export class ProductCatalog {
  readonly specs: Specifications;
  private readonly lookup;
  private readonly product;
  private readonly alias;
  private readonly current;
  private readonly priorIdentity;
  private readonly supersede;
  private readonly decision;

  constructor(private readonly db: DatabaseSync) {
    this.specs = new Specifications(db);
    this.lookup = db.prepare(`
      SELECT p.id, p.identity, s.snapshot FROM product_keys k JOIN products p ON p.id = k.product_id
      JOIN observations s ON s.id = p.created_from WHERE k.alias = ?
    `);
    this.product = db.prepare(`INSERT INTO products(id, created_from, identity) VALUES(${nextId('products')}, ?, ?)`);
    this.alias = db.prepare('INSERT INTO product_keys(alias, product_id) VALUES(?, ?)');
    this.current = db.prepare('SELECT * FROM product_decisions WHERE offer_id = ? AND active = 1');
    // Extract only what an incoming observation needs. Leave the full
    // evidence (including manual decisions) intact for correct() and audit.
    this.priorIdentity = db.prepare(`
      SELECT observation_id, product_id, reason, json_extract(evidence, '$.identity') AS identity
      FROM product_decisions WHERE offer_id = ? AND active = 1
    `);
    this.supersede = db.prepare('UPDATE product_decisions SET active = 0 WHERE offer_id = ? AND active = 1');
    this.decision = db.prepare(`
      INSERT INTO product_decisions(id, offer_id, observation_id, product_id, reason, evidence, decided_ms, active)
      VALUES(${nextId('product_decisions')}, ?, ?, ?, ?, ?, ?, 1)
    `);
  }

  /** Only called by Ledger.record and backfill inside their write transaction. */
  observe(offerId: number, observationId: number, s: Snapshot) {
    const identity = identityOf(s);
    const previous = this.priorIdentity.get(offerId);
    const manual = previous && String(previous.reason).startsWith('operator_');
    if (!manual && previous?.identity === JSON.stringify(identity)) return;
    if (manual) {
      // A richer parser alone must not supersede an operator's correction.
      const prior = this.db.prepare('SELECT snapshot FROM observations WHERE id = ?').get(previous.observation_id!);
      if (prior && JSON.stringify(identityOf(JSON.parse(String(prior.snapshot)))) === JSON.stringify(identity)) return;
    }
    const matches = new Map<number, Identity>();
    let changed = false;
    for (const key of identity.keys) {
      const row = this.lookup.get(key);
      if (row && !matches.has(Number(row.id))) {
        const product = JSON.parse(String(row.identity)) as Identity;
        matches.set(Number(row.id), product);
        changed ||= changedOrigin(product, String(row.snapshot));
      }
    }
    const evidence = { identity, candidates: [...matches.keys()] };
    const match = evidence.candidates[0];
    const product = match && matches.get(match);
    let reason = identity.problem;
    if (manual) reason = 'operator_evidence_changed';
    else if (!reason && matches.size > 1) reason = 'conflicting_aliases';
    else if (!reason && changed) reason = 'origin_evidence_changed';
    else if (!reason && product && conflicts(product, identity)) reason = 'variant_conflict';
    else if (!reason && product && identity.keys.some(key => !product.keys.includes(key))) reason = 'unconfirmed_alias';
    else if (!reason && previous?.product_id && previous.product_id !== match) reason = 'identity_changed';

    if (reason) return this.replace(offerId, observationId, null, reason, evidence);
    const productId = match ?? Number(this.product.run(observationId, JSON.stringify(identity)).lastInsertRowid);
    if (!match) for (const key of identity.keys) this.alias.run(key, productId);
    this.replace(offerId, observationId, productId, identity.gtin ? 'checked_gtin' : 'manufacturer_mpn', evidence);
  }

  private replace(offerId: number, observationId: number, productId: number | null, reason: string, evidence: Evidence) {
    this.supersede.run(offerId);
    return Number(this.decision.run(offerId, observationId, productId, reason, JSON.stringify(evidence), Date.now()).lastInsertRowid);
  }

  /** Compare-and-set against a specific decision. Null explicitly removes
   * the association. No offer, product, alias or price row is overwritten. */
  correct(offerId: number, expectedDecision: number, productId: number | null): number {
    return transaction(this.db, () => {
      const active = this.current.get(checked(offerId));
      if (!active || active.id !== checked(expectedDecision)) throw new Error('Stale catalog decision');
      const evidence = JSON.parse(String(active.evidence)) as Evidence;
      if (productId !== null) {
        const target = this.db.prepare('SELECT identity FROM products WHERE id = ?').get(checked(productId));
        if (!target || (JSON.parse(String(target.identity)) as Identity).kind !== evidence.identity.kind) {
          throw new RangeError('Unknown or incompatible product');
        }
      }
      return this.replace(offerId, Number(active.observation_id), productId,
        productId === null ? 'operator_removed' : 'operator_linked', evidence);
    });
  }

  /** Bind a read-only price reference to the exact latest observation and its
   * active decision in a single query, including when another process writes. */
  referenceSubject(offerId: number) {
    const row = this.db.prepare(`
      SELECT s.id, s.observed_ms, s.snapshot, d.reason, d.product_id
      FROM offers o JOIN observations s ON o.latest = s.id
      LEFT JOIN product_decisions d ON d.offer_id = o.id AND d.active = 1
      WHERE o.id = ?
    `).get(checked(offerId));
    if (!row) return;
    return {
      observationId: Number(row.id), observedMs: Number(row.observed_ms),
      snapshot: JSON.parse(String(row.snapshot)) as Snapshot,
      automatic: !!row.product_id && (row.reason === 'checked_gtin' || row.reason === 'manufacturer_mpn'),
    };
  }

  products(page: CatalogPage = {}) {
    return this.db.prepare(`
      SELECT p.id, p.created_from AS observationId, p.identity,
        (SELECT count(*) FROM product_decisions d WHERE d.product_id = p.id AND d.active = 1) AS offers
      FROM products p WHERE p.id > ? ORDER BY p.id LIMIT ?
    `).all(...bounds(page)).map(row => ({
      productId: Number(row.id), observationId: Number(row.observationId),
      identity: JSON.parse(String(row.identity)) as Identity, offers: Number(row.offers),
    }));
  }

  members(productId: number, page: CatalogPage = {}) {
    return this.db.prepare(`
      SELECT d.offer_id AS offerId, d.id AS decisionId, o.provider, o.external_id AS externalId,
             o.last_ms AS lastSeenMs, s.title, s.currency, s.amount, s.format
      FROM product_decisions d JOIN offers o ON d.offer_id = o.id JOIN observations s ON o.latest = s.id
      WHERE d.product_id = ? AND d.active = 1 AND d.offer_id > ? ORDER BY d.offer_id LIMIT ?
    `).all(checked(productId), ...bounds(page));
  }

  review(page: CatalogPage = {}) {
    return this.db.prepare(`
      SELECT d.id AS decisionId, d.offer_id AS offerId, d.observation_id AS observationId,
             o.provider, o.external_id AS externalId, s.title, d.reason, d.evidence
      FROM product_decisions d JOIN offers o ON d.offer_id = o.id JOIN observations s ON s.id = d.observation_id
      WHERE d.active = 1 AND d.product_id IS NULL AND d.reason != 'operator_removed'
        AND d.id > ? ORDER BY d.id LIMIT ?
    `).all(...bounds(page)).map(({ evidence, ...row }) => ({
      ...row, decisionId: Number(row.decisionId), offerId: Number(row.offerId),
      evidence: JSON.parse(String(evidence)) as Evidence,
    }));
  }

  decisions(offerId: number, page: CatalogPage = {}) {
    return this.db.prepare(`
      SELECT id AS decisionId, product_id AS productId, observation_id AS observationId,
        reason, decided_ms AS decidedMs, active, evidence
      FROM product_decisions WHERE offer_id = ? AND id > ? ORDER BY id LIMIT ?
    `).all(checked(offerId), ...bounds(page)).map(({ evidence, ...row }) => ({
      ...row, decisionId: Number(row.decisionId), evidence: JSON.parse(String(evidence)) as Evidence,
    }));
  }

  /** Reassess only existing automatic links. Scan a bounded offer page even
   * when most offers are unlinked. Applying always reads again under the
   * same write lock as the append, never trusts IDs returned by a preview. */
  recheck(page: CatalogPage = {}, apply = false, approved?: readonly ApprovedReview[]) {
    const scan = () => {
      const [after, limit] = bounds(page);
      const batch = this.db.prepare(`
        WITH batch AS MATERIALIZED (SELECT id, latest FROM offers WHERE id > ? ORDER BY id LIMIT ?)
        SELECT o.id, o.latest, d.id AS decision, d.product_id, p.identity,
               s.snapshot, origin.snapshot AS original
        FROM batch o LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1
          AND d.reason IN ('checked_gtin','manufacturer_mpn') AND d.product_id IS NOT NULL
        LEFT JOIN products p ON p.id=d.product_id
        LEFT JOIN observations origin ON origin.id=p.created_from
        LEFT JOIN observations s ON s.id=o.latest AND d.id IS NOT NULL
        ORDER BY o.id
      `).all(after, limit);
      let checked = 0;
      const flagged: (ApprovedReview & { reviewId: number | null })[] = [];
      for (const row of batch) {
        if (row.decision == null) continue;
        checked++;
        const identity = identityOf(JSON.parse(String(row.snapshot)) as Snapshot);
        const product = JSON.parse(String(row.identity)) as Identity;
        const reason = identity.problem ?? (changedOrigin(product, String(row.original)) ? 'origin_evidence_changed' :
          conflicts(product, identity) ? 'variant_conflict' :
          identity.keys.some(k => !product.keys.includes(k)) ? 'unconfirmed_alias' : null);
        if (!reason) continue;
        const offerId = Number(row.id), productId = Number(row.product_id);
        if (approved) {
          const pin: ApprovedReview | undefined = approved[flagged.length];
          if (!apply || !pin || pin.offerId !== offerId || pin.productId !== productId ||
              pin.decisionId !== row.decision || pin.observationId !== row.latest || pin.reason !== reason) {
            throw new Error('Stale catalog recheck');
          }
        }
        const reviewId: number | null = apply ? this.replace(offerId, Number(row.latest), null, reason,
          { identity, candidates: [productId] }) : null;
        flagged.push({ offerId, productId, observationId: Number(row.latest), decisionId: Number(row.decision), reason, reviewId });
      }
      if (approved && approved.length !== flagged.length) throw new Error('Stale catalog recheck');
      return { scanned: batch.length, checked, flagged, applied: apply,
        nextAfter: batch.length < limit ? null : Number(batch.at(-1)!.id) };
    };
    return apply ? transaction(this.db, scan) : scan();
  }

  /** Explicitly migrate old observations in short, replay-safe transactions. */
  backfill(limit = 50) {
    return transaction(this.db, () => {
      const batch = this.db.prepare(`
        SELECT o.id, s.id AS observationId, s.snapshot
        FROM offers o JOIN observations s ON s.id = o.latest
        WHERE NOT EXISTS (SELECT 1 FROM product_decisions d WHERE d.active = 1 AND d.offer_id = o.id)
        ORDER BY o.id LIMIT ?
      `).all(checked(limit, 1, 100));
      for (const row of batch) this.observe(Number(row.id), Number(row.observationId), JSON.parse(String(row.snapshot)) as Snapshot);
      return batch.length;
    });
  }
}
