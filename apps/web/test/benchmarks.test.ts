import assert from 'node:assert/strict';
import test from 'node:test';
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
