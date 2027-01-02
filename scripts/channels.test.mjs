import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate, catalog, cohort, csv } from './channels.mjs';

const read = file => readFileSync(new URL('../research/distribution/' + file, import.meta.url), 'utf8');
const rows = catalog();
const example = JSON.parse(read('synthetic-cohort.json'));

test('channel sources agree with the complete safe CSV export', () => {
  assert.equal(rows.length, 80);
  assert.equal(csv(rows), read('channels.csv'));
  assert.equal(rows.filter(r => r.priority === 'first').length, 16);
  const first = rows[0];
  assert.throws(() => validate([first, first]), /duplicate/);
  for (const bad of [{ url: 'http://example.com' }, { role: 'buy' }, { effort: '' }, { id: 'email@domain' }]) {
    assert.throws(() => validate([{ ...first, ...bad }]));
  }
  assert.throws(() => csv([{ ...first, move: '=1+1' }]), /Unsafe/);
});

test('cohorts count labor even when placement is free and separate renewals', () => {
  const metrics = cohort(example);
  assert.equal(metrics.visitorToPaid, 0.025);
  assert.equal(metrics.signupToPaid, 0.25);
  assert.equal(metrics.paidToActivated, 0.8);
  assert.equal(metrics.repeatPerActivated, 0.75);
  assert.equal(metrics.firstRenewal, 0.6);
  assert.equal(metrics.cashCacCents, 0);
  assert.equal(metrics.loadedCacCents, 2400);
  assert.equal(metrics.costPerRenewedCents, 4000);
  assert.equal(cohort({ ...example, renewalsDue: 4 }).costPerRenewedCents, null);
  const empty = cohort({ ...example, signups: 0, paid: 0, activated: 0, repeat: 0, renewalsDue: 0, renewed: 0 });
  assert.equal(empty.visitorToPaid, 0);
  assert.equal(empty.firstRenewal, null);
  assert.equal(empty.loadedCacCents, null);
  assert.equal(empty.acquisitionCents, 12000);
});

test('rejects impossible counts, personal fields and attribution of renewals or activation as acquisition', () => {
  for (const patch of [{ channel: 'ai-codex' }, { channel: 'web-email' }, { visitors: 1 }, { renewed: 7 },
    { repeat: -1 }, { minutes: 3.2 }, { email: 'x' }, { hourlyCents: null }, { paid: 21 }]) {
    assert.throws(() => cohort({ ...example, ...patch }));
  }
});
