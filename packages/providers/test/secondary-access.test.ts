import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_PROVIDERS, defaultRegistry, providerReadiness, secondarySources } from '../src/index.js';

test('file-only and restricted listings never advertise an executable network adapter', () => {
  assert.equal(ALL_PROVIDERS.length, defaultRegistry.count());
  for (const id of ['facebook-marketplace', 'offerup', 'mercari', ...secondarySources.keys()]) {
    const provider = defaultRegistry.get(id)!;
    assert.equal(providerReadiness(provider), 'disabled', id);
    assert.equal(provider.definition.cost, 'restricted', id);
    assert.ok(provider.definition.disabledReason, id);
    assert.equal(provider.definition.hasLiveFetch, false, id);
    assert.equal(provider.supports({ mode: 'pc' }), false);
  }
});
