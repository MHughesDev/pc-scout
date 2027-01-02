import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewTrial, type Trial } from '../src/host/trial-report.js';
const day = 86400000;
const base: Trial = { kind:'simulation', hostAlias:'trial', startMs:day, channels:['storage'], grants:['storage'],
  maxBytes:1000000, maxRequests:30, restartMs:day*4+1000, days:[] };
test('no automatic scope expansion, unbounded host or missing planned restart', () => {
  reviewTrial(base);
  for (const change of [{ grants:[] }, { channels:['weekly'] }, { channels:['storage','storage'] },
    { maxBytes:0 }, { maxRequests:-1 }, { restartMs:0 }, { hostAlias:'private/secret' }]) {
    assert.throws(() => reviewTrial({ ...base,...change } as Trial));
  }
});
