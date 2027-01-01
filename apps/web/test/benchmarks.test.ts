import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import sample from '../src/data/blender-sample.json' with { type: 'json' };
import { blender } from '../src/lib/blender.js';
import { efficiencyLabel, referenceResults } from '../src/lib/benchmarks.js';

test('reference catalog uses distinct linked public submissions and filters by hardware, backend and version', () => {
  assert.ok(blender.length > 0);
  assert.equal(new Set(blender.map(row => row.link)).size, blender.length);
  for (const r of blender) {
    assert.match(r.link, /^https:\/\/opendata\.blender\.org\/benchmarks\/[0-9a-f-]{36}\/$/);
    assert.ok(Number.isFinite(Date.parse(r.utc)) && r.score > 0);
  }
  const results = referenceResults('rtx 4090 optix', '4.2.0');
  assert.ok(results.length);
  assert.ok(results.every(r => r.device.includes('4090') && r.version === '4.2.0' && r.backend.includes('OPTIX')));
  assert.equal(referenceResults('no device by that name', '').length, 0);
});

test('time and throughput metrics expose different denominators', () => {
  assert.equal(efficiencyLabel('lower', 's', 'EUR'), '1 / (s × EUR)');
  assert.equal(efficiencyLabel('higher', 'MB/s', 'USD'), 'MB/s per USD');
});

test('Blender snapshot retains prior evidence, excludes private fields and fits the lazy data budget', () => {
  assert.equal(sample.source, 'https://opendata.blender.org/snapshots/opendata-latest.zip');
  assert.equal(sample.license, 'CC0-1.0');
  assert.equal(sample.file, 'opendata-' + sample.date + '-000000+0000.jsonl');
  assert.equal(sample.sha256, 'f5766e9d30b2cdbb8b2f6ac552cde909a330785b2f41f79f1f3045f233d3aad0');
  assert.equal(sample.records, 443067);
  assert.equal(sample.rows.length, 2000);
  assert.equal(sample.preserved, 90);
  const rows = new Set(sample.rows.map(row => row[0]));
  const old = readFileSync(new URL('../../../scripts/blender-baseline.txt', import.meta.url), 'utf8').trim().split(/\r?\n/);
  assert.equal(old.length, 90);
  assert.ok(old.every(id => rows.has(id)));
  assert.ok(readFileSync(new URL('../src/data/blender-sample.json', import.meta.url)).length < 340000);
  for (const [i, row] of blender.entries()) {
    assert.equal(sample.rows[i]!.length, 7);
    assert.ok(!/[@<>\x00-\x1f]/.test(row.device) && row.device.length < 120);
    assert.match(row.backend, /^(?:CPU|GPU \((?:OPTIX|CUDA|HIP|ONEAPI|METAL)\))$/);
    assert.ok(['Windows', 'Linux', 'macOS'].includes(row.os));
    assert.ok(Date.parse(row.utc) < Date.parse(sample.date));
    assert.ok(!i || row.utc <= blender[i - 1]!.utc);
    assert.equal('productId' in row || 'price' in row || 'perCost' in row, false);
  }
});
