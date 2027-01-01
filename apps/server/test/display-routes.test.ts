import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerEnergy } from '../src/energy/routes.js';
import type { DisplayPage } from '@pc-scout/core';

test('display API reconciles both released tables and reports field-specific support before filtering', async t => {
  const app = Fastify();
  registerEnergy(app);
  t.after(() => app.close());
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Must remain offline'));
  const endpoint = '/api/display-models?';
  const read = async (query = '') => (await app.inject(endpoint + query)).json<DisplayPage>();
  const data = await read();
  assert.deepEqual(data.coverage, {
    raw: 49627, codes: 22048, groups: 29015, evidence: 49599, disputed: 1778,
    bothInputs: 3284, differentMakers: 74, differentInches: 1249, differentResolutions: 1078,
    resolution: 49542, diagonal: 48564, dated: 44399, truncatedMakers: 1738,
    losses: { invalidCode: 28, invalidResolution: 9, invalidInches: 6, invalidYear: 69 },
  });
  assert.equal(data.total, data.coverage.codes);
  assert.equal(data.sources.length, 2);
  assert.equal(data.license, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(new Set([...data.items, ...(await read('offset=15')).items].map(x => x.code)).size, 30);
  assert.equal((await read('review=disputed')).total, 1778);
  const match = await read('input=digital&q=Dell+1920%C3%971080&code=dela0e9');
  assert.equal(match.total, 1);
  assert.equal(match.items[0]?.samples, 5);
  assert.equal(match.items[0]?.disputed, true);
  assert.deepEqual(match.items[0]?.variants.map(v => [v.resolution, v.samples]), [['3840x2160', 4], ['1920x1080', 1]]);
  assert.deepEqual(match.coverage, data.coverage);
  assert.equal((await read('input=analog&code=DELA0E9')).total, 0);
  assert.equal((await read('q=1080+2160&code=DELA0E9')).total, 0);
  assert.equal((await read('code=VES3700')).items[0]?.variants.length, 53);
  for (const q of ['input=hdmi', 'offset=-1', 'code=AB1234', 'q=' + 'X'.repeat(97), 'review=trusted']) {
    assert.equal((await app.inject(endpoint + q)).statusCode, 400);
  }
});
