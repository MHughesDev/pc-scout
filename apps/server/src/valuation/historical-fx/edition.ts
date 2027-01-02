import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const ecb = {
  publisher: 'European Central Bank',
  source: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml',
  terms: 'https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html',
  digest: '2384c216e471a0345e86d08e8e576f0ed7b613d9bfe0b4218583cefb8cdf4a6d',
  bytes: 68415,
  lastModified: '2026-12-31T14:56:14Z',
  captured: '2027-01-02T00:30:31Z',
  base: 'EUR',
} as const;

/** Original public reference publication. Never use a private live API
 * response as a release or promote this material to merchant or live FX. */
export function edition() {
  const bytes = readFileSync(new URL('./eurofxref-hist-90d.xml', import.meta.url));
  if (bytes.length !== ecb.bytes || createHash('sha256').update(bytes).digest('hex') !== ecb.digest) {
    throw Error('ECB edition integrity check failed');
  }
  return bytes.toString('utf8');
}
