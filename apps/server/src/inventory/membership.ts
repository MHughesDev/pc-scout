import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/** Two inventories restored from one backup may assign the same next IDs
 * to different offers. Bind approval to the actual decision and seller
 * record too. Keep all provider data inside the local digest. */
export function membership(db: DatabaseSync, productId: number) {
  const rows = db.prepare(`SELECT d.*, o.provider, o.external_id
    FROM product_decisions d JOIN offers o ON o.id=d.offer_id
    WHERE d.product_id=? AND d.active=1 ORDER BY d.id LIMIT 10001`).iterate(productId);
  const offers: number[] = [];
  const hash = createHash('sha256');
  for (const row of rows) {
    offers.push(Number(row.offer_id));
    hash.update(JSON.stringify(row)).update('\n');
  }
  return { offers, pin: hash.digest('hex') };
}
