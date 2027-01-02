import assert from 'node:assert/strict';
import test from 'node:test';
import { ecb, edition } from '../src/valuation/historical-fx/edition.js';

test('PC-135 preserves the original ECB edition, metadata and capture boundary', () => {
  const xml = edition();
  assert.match(xml, /<gesmes:name>European Central Bank<\/gesmes:name>/);
  assert.equal((xml.match(/<Cube time=/g) ?? []).length, 63);
  assert.equal(ecb.base, 'EUR');
  assert.ok(Date.parse(ecb.captured) > Date.parse(ecb.lastModified));
});
