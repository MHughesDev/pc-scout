import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../inventory/database.js';
import type { Identity } from '../inventory/identity.js';

export interface Benchmark {
  productId: number;
  productKey: string;
  kind: 'pc' | 'part';
  verifiedVariant: true;
  workload: string;
  version: string;
  profile: string;
  configuration: string;
  unit: string;
  direction: 'higher' | 'lower';
  score: number;
  evidence: 'measured' | 'estimated';
  samples: number;
  methodology: string;
  testedMs: number;
  source: string;
  sampleId: string;
  attribution: string;
  license: string;
  licensed: true;
}

const schema = `
  CREATE TABLE IF NOT EXISTS benchmarks_v1 (
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    source TEXT NOT NULL, sample_id TEXT NOT NULL,
    workload TEXT NOT NULL, tested_ms INTEGER NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (source, sample_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS benchmarks_product_v1 ON benchmarks_v1(product_id);
  CREATE INDEX IF NOT EXISTS benchmarks_workload_v1 ON benchmarks_v1(workload, tested_ms DESC);
`;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new RangeError(message);
}

function label(value: unknown, max = 100): string {
  check(typeof value === 'string' && value.length > 0 && value.length <= max &&
    value === value.trim() && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value), 'Invalid label');
  return value;
}

function parse(input: unknown, now: number): Benchmark {
  check(input && typeof input === 'object' && !Array.isArray(input), 'Expected a benchmark record');
  const r = input as Benchmark;
  check(Number.isSafeInteger(r.productId) && r.productId > 0 && (r.kind === 'part' || r.kind === 'pc')
    && r.verifiedVariant === true, 'Verify the tested product and its exact configuration');
  check(r.direction === 'higher' || r.direction === 'lower', 'Invalid score direction');
  check(Number.isFinite(r.score) && r.score >= 1e-9 && r.score <= 1e15, 'Invalid score');
  check(Number.isSafeInteger(r.samples) && r.samples <= 1_000_000 &&
    ((r.evidence === 'measured' && r.samples > 0) || (r.evidence === 'estimated' && r.samples === 0)),
    'Declare a positive measured sample count or zero for an estimate');
  check(Number.isSafeInteger(r.testedMs) && r.testedMs > 0 && r.testedMs <= now, 'Invalid test timestamp');
  check(r.licensed === true && /^(CC0-1\.0|CC-BY-4\.0|CC-BY-SA-4\.0|LicenseRef-[a-zA-Z0-9.-]+)$/.test(label(r.license, 72)),
    'Missing license or authorization');
  const source = new URL(label(r.source, 500));
  check(source.protocol === 'https:' && !source.username && !source.password && !source.search &&
    !source.hash && !source.port && source.hostname.includes('.') && !source.hostname.endsWith('.local') &&
    !/^[0-9.]+$/.test(source.hostname), 'Expected a public HTTPS result without credentials or query parameters');
  check(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(label(r.sampleId, 96)), 'Invalid sample reference');

  // Rebuild in a stable order for replay, never copy arbitrary headers or raw payloads.
  const clean: Benchmark = {
    productId: r.productId, productKey: label(r.productKey, 300), kind: r.kind, verifiedVariant: true,
    workload: label(r.workload), version: label(r.version, 64), profile: label(r.profile, 200),
    configuration: label(r.configuration, 400), unit: label(r.unit, 40), direction: r.direction,
    score: r.score, evidence: r.evidence, samples: r.samples, methodology: label(r.methodology, 400),
    testedMs: r.testedMs, source: source.href, sampleId: r.sampleId,
    attribution: label(r.attribution, 180), license: r.license, licensed: true,
  };
  check(Object.keys(r).every(k => Object.hasOwn(clean, k)), 'Unexpected benchmark fields');
  return clean;
}

export function matchesSubject(identity: Identity, sample: Benchmark) {
  if (identity.problem || identity.kind !== sample.kind || !identity.keys.includes(sample.productKey)) return false;
  const v = identity.variant;
  if ((v.packSize ?? 1) !== 1) return false;
  // No projection of component scores onto whole systems or partially described builds.
  return sample.kind === 'part' ? !!v.type : !!(v.cpu && v.gpu && v.capacity && v.driveGB);
}

export class BenchmarkLibrary {
  constructor(private readonly db: DatabaseSync) {
    transaction(db, () => db.exec(schema));
  }

  record(data: unknown, now = Date.now()) {
    check(Array.isArray(data) && data.length > 0 && data.length <= 1000, 'Expected 1 to 1,000 tests');
    return transaction(this.db, () => {
      const product = this.db.prepare('SELECT identity FROM products WHERE id=?');
      const prior = this.db.prepare('SELECT payload FROM benchmarks_v1 WHERE source=? AND sample_id=?');
      const add = this.db.prepare('INSERT INTO benchmarks_v1(product_id, source, sample_id, workload, tested_ms, payload) VALUES(?,?,?,?,?,?)');
      let added = 0;
      for (const [index, raw] of data.entries()) {
        let r: Benchmark;
        try { r = parse(raw, now); } catch (error) {
          throw new RangeError('Invalid benchmark at row ' + (index + 1) +
            (error instanceof RangeError ? ' (' + error.message + ')' : ''));
        }
        const row = product.get(r.productId);
        check(row && matchesSubject(JSON.parse(String(row.identity)) as Identity, r),
          'Catalog key, type or complete system evidence missing at row ' + (index + 1));
        const body = JSON.stringify(r);
        const exists = prior.get(r.source, r.sampleId);
        if (exists) {
          check(exists.payload === body, 'Conflicting benchmark identifier at row ' + (index + 1));
          continue;
        }
        add.run(r.productId, r.source, r.sampleId, r.workload, r.testedMs, body);
        added++;
      }
      return { added, replayed: data.length - added };
    });
  }

  workloads() {
    return this.db.prepare(`
      SELECT workload, count(*) AS samples FROM benchmarks_v1 GROUP BY workload ORDER BY workload
    `).all().map(row => ({ workload: String(row.workload), samples: Number(row.samples) }));
  }
}
