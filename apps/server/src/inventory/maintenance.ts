import { invalidateArchive } from './archive-guard.js';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './database.js';
import { inventoryExtensions } from './extensions.js';
import { rememberIds } from './local-ids.js';

function positive(value: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new RangeError('Invalid maintenance argument');
  return value;
}

/** Trim price samples in bounded, restartable batches. Pin latest observations,
 * catalog decisions and valuation evidence even when older than the cutoff. */
export function compactHistory(db: DatabaseSync, days: number, limit = 250, beforeApply?: () => void, now = Date.now()) {
  const cutoffMs = positive(now) - positive(days, 36500) * 86_400_000;
  positive(limit, 1000);
  return transaction(db, () => {
    const apply = beforeApply !== undefined;
    beforeApply?.();
    // Settlement proofs cascade through sales. Pin that parent even for
    // legacy sales without proof. Explicit offer erasure still cascades.
    const pins = inventoryExtensions(db, 'observations')
      .map(table => 'AND NOT EXISTS (SELECT 1 FROM main.' + table + ' e WHERE e.observation_id = s.id)').join(' ');
    const ids = db.prepare(`
      SELECT s.id FROM observations s JOIN offers o ON o.id = s.offer_id
      WHERE s.observed_ms < ? AND s.id <> o.latest
        AND NOT EXISTS (SELECT 1 FROM product_decisions d WHERE d.observation_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM products p WHERE p.created_from = s.id)
        ${pins}
      ORDER BY s.observed_ms, s.id LIMIT ?
    `).all(cutoffMs, limit);
    if (apply && ids.length) {
      rememberIds(db);
      const remove = db.prepare('DELETE FROM observations WHERE id = ?');
      for (const row of ids) remove.run(row.id!);
      invalidateArchive(db);
    }
    return { cutoffMs, limit, selected: ids.length, removed: apply ? ids.length : 0 };
  });
}

/** Erase one observed offer. A changed latest observation invalidates the
 * selection. Counts and replay protection in runs carry no offer payload.
 * A product can survive loss of its source only with independent proof. */
export function forgetOffer(db: DatabaseSync, offer: number, latest: number, beforeApply?: () => void) {
  positive(offer);
  positive(latest);
  return transaction(db, () => {
    const apply = beforeApply !== undefined;
    beforeApply?.();
    if (!db.prepare('SELECT 1 FROM offers WHERE id = ? AND latest = ?').get(offer, latest)) {
      throw new Error('Missing offer or changed observation. Inspect the latest inventory before removal.');
    }
    const samples = Number(db.prepare('SELECT count(*) AS n FROM observations WHERE offer_id = ?').get(offer)!.n);
    const origins = db.prepare(`
      SELECT p.id, (
        SELECT d.observation_id FROM product_decisions d
        WHERE d.product_id = p.id AND d.offer_id <> ? AND d.active = 1
        AND d.reason IN ('checked_gtin', 'manufacturer_mpn')
        AND json_extract(d.evidence, '$.identity') = p.identity
        ORDER BY d.id LIMIT 1
      ) AS replacement
      FROM products p JOIN observations s ON s.id = p.created_from WHERE s.offer_id = ?
    `).all(offer, offer);
    const impact = { offer, latest, samples, reanchored: 0, retired: 0, heldForReview: 0, specifications: 0, applied: apply };
    if (apply) {
      rememberIds(db);
      db.prepare('DELETE FROM product_decisions WHERE offer_id = ?').run(offer);
    }

    for (const origin of origins) {
      if (origin.replacement != null) {
        impact.reanchored++;
        if (apply) db.prepare('UPDATE products SET created_from = ? WHERE id = ?').run(origin.replacement, origin.id!);
        continue;
      }

      impact.retired++;
      impact.heldForReview += Number(db.prepare(`
        SELECT count(*) AS n FROM product_decisions WHERE product_id = ? AND offer_id <> ? AND active = 1
      `).get(origin.id!, offer)!.n);
      impact.specifications += Number(db.prepare('SELECT count(*) AS n FROM product_specifications WHERE product_id = ?')
        .get(origin.id!)!.n);
      if (!apply) continue;

      // Preserve other sellers' history and move unsupported associations to
      // review. Never silently transfer an operator's link to another product.
      db.prepare(`
        UPDATE product_decisions SET product_id = NULL, reason = 'origin_removed' WHERE product_id = ?
      `).run(origin.id!);
      db.prepare(`
        UPDATE product_decisions AS d SET evidence = json_set(d.evidence, '$.candidates',
          (SELECT json_group_array(value) FROM json_each(d.evidence, '$.candidates') WHERE value <> ?))
        WHERE EXISTS (SELECT 1 FROM json_each(d.evidence, '$.candidates') WHERE value = ?)
      `).run(origin.id!, origin.id!);
      db.prepare('DELETE FROM product_specifications WHERE product_id = ?').run(origin.id!);
      db.prepare('DELETE FROM product_keys WHERE product_id = ?').run(origin.id!);
      db.prepare('DELETE FROM products WHERE id = ?').run(origin.id!);
    }

    if (apply) {
      db.prepare('UPDATE offers SET latest = NULL WHERE id = ?').run(offer);
      db.prepare('DELETE FROM observations WHERE offer_id = ?').run(offer);
      db.prepare('DELETE FROM offers WHERE id = ?').run(offer);
      invalidateArchive(db);
    }
    return impact;
  });
}
