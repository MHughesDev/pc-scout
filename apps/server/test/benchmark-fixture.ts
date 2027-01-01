import type { Benchmark } from '../src/benchmarks/library.js';
import { at } from './valuation-fixture.js';

export function sample(patch: Partial<Benchmark> = {}): Benchmark {
  return {
    productId: 1, productKey: 'gtin:00036000291452', kind: 'part', verifiedVariant: true,
    workload: 'Synthetic test', version: '1.2', profile: 'Desktop, single worker',
    configuration: '32 GB 2x16 GB UDIMM', unit: 'GB/s', direction: 'higher',
    score: 40, evidence: 'measured', samples: 2, methodology: 'Median of repeated tests',
    testedMs: at - 1000, source: 'https://lab.example.org/results/ram', sampleId: 's1',
    attribution: 'Synthetic test suite', license: 'LicenseRef-Synthetic', licensed: true, ...patch,
  };
}
