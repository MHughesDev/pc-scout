import { review, type ReviewRequest } from './claim-review.js';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { CPU_SKUS, GPU_MODELS } from '@pc-scout/core';

type Kind = 'cpu' | 'gpu';

function release(kind: Kind, rows: typeof CPU_SKUS | typeof GPU_MODELS) {
  return {
    kind, rows, source: 'packages/core/src/taxonomy/' + kind + '.ts',
    version: kind + ':' + createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
  };
}

const references = { cpu: release('cpu', CPU_SKUS), gpu: release('gpu', GPU_MODELS) };

/** Called inside the migration transaction. An updated table gets a new
 * release. Older model rows remain addressable by their original version. */
export function seedHardware(db: DatabaseSync) {
  const add = db.prepare('INSERT INTO hardware_releases VALUES(?, ?, ?, ?) ON CONFLICT(version) DO NOTHING');
  const insert = db.prepare('INSERT INTO hardware_models VALUES(?, ?, ?)');
  for (const ref of Object.values(references)) {
    if (!add.run(ref.version, ref.kind, ref.source, Date.now()).changes) continue;
    for (const model of ref.rows) insert.run(ref.version, model.id, JSON.stringify(model));
  }
}

export interface VerifiedField {
  field: string;
  value: string | number | boolean;
  source: string;
  license: string;
  verifiedMs: number;
  confidence: number;
}

export class Specifications {
  constructor(private readonly db: DatabaseSync) {}

  reviewClaims(dir: string, request: ReviewRequest) {
    return review(this.db, this, dir, request, Date.now());
  }

  releases() {
    return Object.values(references).map(({ kind, version, source, rows }) =>
      ({ kind, version, source, models: rows.length, license: null, verified: false }));
  }

  /** A core model is a lookup hint. Only the local operator can attach
   * a separately checked field to a product. */
  reference(kind: Kind, modelId: string, version = references[kind].version) {
    const row = this.db.prepare(`
      SELECT r.version, r.kind, r.source, r.loaded_ms AS loadedMs, m.data
      FROM hardware_models m JOIN hardware_releases r ON r.version = m.version
      WHERE m.version = ? AND m.model_id = ? AND r.kind = ?
    `).get(version, modelId, kind);
    if (!row) return null;
    return { version: row.version, kind: row.kind, source: row.source, loadedMs: row.loadedMs,
      license: null, verified: false, model: JSON.parse(String(row.data)) as Record<string, unknown> };
  }

  /** The operator attests to checking the source and its permitted use.
   * This method never downloads material or guesses the license. */
  attest(productId: number, claim: VerifiedField) {
    const now = Date.now();
    const url = new URL(claim.source);
    if (!Number.isSafeInteger(productId) || productId < 1 || url.protocol !== 'https:' || url.username || url.password ||
        url.search || url.hash || url.href.length > 1024 || !url.hostname.includes('.') ||
        !/^[a-z][a-z0-9_.]{0,63}$/i.test(claim.field) || !claim.license.trim() || claim.license.length > 128 ||
        !Number.isSafeInteger(claim.verifiedMs) || claim.verifiedMs <= 0 || claim.verifiedMs > now ||
        !Number.isFinite(claim.confidence) || claim.confidence < 0 || claim.confidence > 1 ||
        !(typeof claim.value === 'boolean' || Number.isFinite(claim.value) ||
          (typeof claim.value === 'string' && claim.value.trim() && claim.value.length <= 256))) {
      throw new RangeError('Invalid specification evidence');
    }
    return this.db.prepare(`
      INSERT INTO product_specifications(product_id, field, value, source, license, verified_ms, recorded_ms, confidence)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
    `).run(productId, claim.field, JSON.stringify(claim.value), url.href, claim.license.trim(),
      claim.verifiedMs, now, claim.confidence).changes === 1;
  }

  fields(productId: number, after = 0, limit = 30) {
    if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isSafeInteger(after) || after < 0 ||
        !Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid specification page');
    return this.db.prepare(`
      SELECT a.id, a.field, a.value, a.license, a.source, a.confidence, a.verified_ms AS verifiedMs,
        a.recorded_ms AS recordedMs, EXISTS (
          SELECT 1 FROM product_specifications b WHERE b.product_id = a.product_id
            AND b.field = a.field AND b.value != a.value
        ) AS conflicting
      FROM product_specifications a WHERE a.product_id = ? AND a.id > ? ORDER BY a.id LIMIT ?
    `).all(productId, after, limit).map(({ value, conflicting, ...row }) => ({
      ...row, id: Number(row.id), field: String(row.field), source: String(row.source),
      license: String(row.license), verifiedMs: Number(row.verifiedMs), confidence: Number(row.confidence),
      conflict: Boolean(conflicting), value: JSON.parse(String(value)) as VerifiedField['value'],
    }));
  }
}
