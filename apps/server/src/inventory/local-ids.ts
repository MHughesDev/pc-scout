import type { DatabaseSync } from 'node:sqlite';

// The original inventory used INTEGER PRIMARY KEY. After explicit removal,
// SQLite may otherwise assign a previously published ID to a new row. Keep
// only four numbers, never a copy of the provider's identifying attributes.
const entities = ['offers', 'observations', 'products', 'product_decisions'] as const;

export function nextId(table: typeof entities[number]) {
  if (!entities.includes(table)) throw new RangeError('Invalid entity');
  return `(SELECT max(
    coalesce((SELECT max(id) FROM ${table}), 0),
    coalesce((SELECT high_id FROM deletion_watermarks WHERE entity = '${table}'), 0)
  ) + 1)`;
}

/** Called inside the same immediate transaction as the removal. */
export function rememberIds(db: DatabaseSync) {
  for (const table of entities) {
    db.prepare(`
      INSERT INTO deletion_watermarks(entity, high_id)
      VALUES (?, (SELECT coalesce(max(id), 0) FROM ${table}))
      ON CONFLICT(entity) DO UPDATE SET high_id = max(high_id, excluded.high_id)
    `).run(table);
  }
}
