// Reduce a pinned PC-85 run to product counts. Keep labels and listing data
// outside the health worker and never execute the benchmark during a refresh.
import { readFileSync } from 'node:fs';
const revision = process.argv[2];
const parser = Number(process.argv[3]);
const data = JSON.parse(readFileSync(0, 'utf8'));
if (!/^[a-f0-9]{40}$/.test(revision) || !Number.isSafeInteger(parser) || parser < 1 ||
    data.population !== 'synthetic' || data.suiteVersion !== 'pc85.synthetic.v1') {
  throw new Error('Expected a pinned synthetic PC-85 summary and parser version');
}
const groups = Object.entries({ all: data, ...data.byStratum }).map(([label, result]) => ({
  label, forward: result.forward.product, reversed: result.reversed.product,
  disagreements: result.orderDisagreements.length,
}));
console.log(JSON.stringify({ revision, parser, suite: data.suiteVersion, groups }, null, 2));
