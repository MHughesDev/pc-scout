import test from 'node:test';
import assert from 'node:assert/strict';
import { powerChecks, type PowerPlan } from '../src/compatibility/power.js';
const proof = { source: 'user', verifiedMs: 1, license: 'user-supplied', confidence: 1 };
const plan: PowerPlan = {
  proof, basis: 'rated-output', outputW: 700, systemRequiredW: 700,
  rails: [{ id: 'R', limitW: 300 }],
  supplies: [{ id: 'wire', rail: 'R', limitW: 300,
    plugs: ['a','b'].map(id => ({ id, type: 'PCIe-8', limitW: 150 })) }],
  loads: ['a','b'].map(plug => ({ id: plug, type: 'PCIe-8', watts: 150, plug })),
  headers: [{ id: 'H', limitA: 0.3, fans: [{ id: 'f1', currentA: 0.1 }, { id: 'f2', currentA: 0.2 }] }],
};
test('peak wattage, EPS substitution, shared cables, headers and duplicated plugs', () => {
  assert.ok(powerChecks(plan).every(c => c.status === 'compatible'));
  const changed = structuredClone(plan);
  changed.basis = 'peak';
  changed.supplies[0]!.limitW = 200;
  changed.rails[0]!.limitW = 280;
  changed.headers[0]!.limitA = 0.2;
  changed.loads[1]!.plug = 'a';
  changed.loads[1]!.type = 'EPS';
  const checks = new Map(powerChecks(changed).map(c => [c.id,c]));
  assert.equal(checks.get('system')?.status, 'unknown');
  for (const [key,short] of Object.entries({ 'cable:wire': 100, 'rail:R': 20, 'header:H': 0.1,
    'dedicated:a': 1, 'connector:b': 1 })) assert.equal(checks.get(key)?.shortfall, short);
});

import { fitChecks, type CoolingLayout } from '../src/compatibility/power.js';
const layout: CoolingLayout = { proof, caseDepthMm: 355, gpuLengthMm: 300, radiatorMm: 30, frontFanMm: 25,
  caseWidthMm: 165, gpuHeightMm: 130, cableBendMm: 35, coolerMm: 165, maxCoolerMm: 165, ramHeightMm: 42,
  underCoolerMm: 42, fanMm: 120, fanMountMm: 120, padMm: 1.5, specifiedPadMm: 1.5 };
test('exact clearances pass, front stack, cable allowance, RAM, fan and pad constraints remain separate', () => {
  assert.ok(fitChecks(layout).every(c => c.status === 'compatible'));
  const oversize = fitChecks({ ...layout, caseDepthMm: 350, cableBendMm: 40, coolerMm: 166, ramHeightMm: 43,
    fanMm: 140, padMm: 1 });
  assert.deepEqual(oversize.map(c => c.shortfall), [5,5,1,1,20,0.5]);
  assert.ok(fitChecks({ proof }).every(c => c.status === 'unknown'));
  assert.equal(fitChecks({ ...layout, frontFanMm: undefined })[0]?.status, 'unknown');
});

import { assessInstallation } from '../src/index.js';
test('the summary preserves units, contradictions and explicitly withholds thermal performance', () => {
  const result = assessInstallation(plan, layout);
  assert.equal(result.status, 'compatible');
  assert.equal(result.thermalPerformance, 'unknown');
  assert.equal(assessInstallation({ ...plan, proof: { ...proof, conflict: true } }, layout).status, 'unknown');
  assert.equal(assessInstallation({ ...plan, loads: [] }, layout).status, 'unknown');
  const blocked = assessInstallation({ ...plan, outputW: 650 }, { ...layout, gpuLengthMm: 305, fanMm: undefined });
  assert.deepEqual(blocked.limiting.map(c => [c.unit,c.shortfall]), [['W',50],['mm',5]]);
  assert.deepEqual(blocked.unresolved, ['fan-mount']);
});
