// An explicit range can include missing weeks at either end of a local scan.
// Only the publisher manifest can establish the last supported release.
import { weeklyPages } from './weekly-index/index.mjs';
import { weekOf } from './release.mjs';

const weekMs = 7 * 86_400_000;
function monday(label) {
  if (typeof label !== 'string' || !/^20\d\d-W\d\d$/.test(label)) throw Error('Expected ISO week');
  const fourth = Date.UTC(Number(label.slice(0,4)), 0, 4);
  const date = fourth - ((new Date(fourth).getUTCDay() + 6) % 7) * 86_400_000 +
    (Number(label.slice(-2)) - 1) * weekMs;
  if (weekOf(date) !== label) throw Error('Invalid ISO week');
  return date;
}

export function deepPlan({ from, through, revision, folder, corrections = [] }) {
  if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision)) throw Error('Require a pinned revision');
  const start = monday(from), end = monday(through);
  if (end < start || end - start >= 260 * weekMs) throw Error('Expected 1–260 weeks');
  if (!Array.isArray(corrections) || corrections.length > 260) throw Error('Invalid correction list');
  const approved = new Map();
  for (const token of corrections) {
    if (typeof token !== 'string' || !/^20\d\d-W\d\d@[a-f0-9]{64}$/.test(token)) throw Error('Require week@digest');
    const [label, digest] = token.split('@');
    if (monday(label) < start || monday(label) > end || approved.has(label)) throw Error('Invalid correction scope');
    approved.set(label, digest);
  }
  const index = new Map();
  for (const page of weeklyPages({ folder, limit: 26 })) {
    for (const row of page.rows) if (row.week >= from && row.week <= through) index.set(row.week, row);
  }
  const unsupported = [], present = [], blocked = [], missing = [], due = [];
  for (let at = end; at >= start; at -= weekMs) {
    const week = weekOf(at), row = index.get(week);
    if (week < '2026-W41') unsupported.push(week);
    else if (row?.reason) blocked.push({ week, reason: row.reason });
    else if (!row) {
      if (approved.has(week)) throw Error('Correction requires an existing week');
      missing.push(week);
      due.push({ week, expected: null });
    } else if (approved.has(week) && row.revision !== revision) {
      if (approved.get(week) !== row.digest) throw Error('Correction base changed');
      due.push({ week, expected: row.digest });
    } else present.push(week);
  }
  return { from, through, revision, present, unsupported, blocked, missing, due };
}
