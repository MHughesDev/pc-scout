import type { Money } from '@pc-scout/core';
import { blender } from './blender.js';

export interface BenchmarkRow {
  sample: {
    workload: string; version: string; profile: string; unit: string;
    kind: 'part' | 'pc'; evidence: 'measured' | 'estimated'; direction: 'higher' | 'lower';
    productId: number; productKey: string; configuration: string; methodology: string; samples: number;
    score: number; testedMs: number; source: string; sampleId: string; attribution: string; license: string;
  };
  provider: string; title: string; url: string; offerId: number; decisionId: number; observationId: number;
  confidence: string; region: string; category: string; condition: string; price: number;
  observedMs: number; native: Money; perCost: number;
  fx: { rate: string; asOf: number; source: string } | null;
  quote: { source: string; shipping: { min: number }; fees: number; duty: number; tax: number } | null;
}

export interface BenchmarkReport {
  asOfMs: number;
  query: { currency: string; basis: string; destination: string; days: number };
  groups: Array<{ key: string; items: BenchmarkRow[] }>;
  excluded: Record<string, number>;
  overflow: boolean;
  cap: number;
}

export function referenceResults(text: string, version: string) {
  const words = text.toLowerCase().trim().split(/\s+/);
  return blender.filter(row => {
    if (version && row.version !== version) return false;
    const search = (row.device + ' ' + row.os + ' ' + row.backend).toLowerCase();
    return words.every(word => search.includes(word));
  });
}

export function efficiencyLabel(direction: 'higher' | 'lower', unit: string, currency: string) {
  return direction === 'higher' ? unit + ' per ' + currency : '1 / (' + unit + ' × ' + currency + ')';
}
