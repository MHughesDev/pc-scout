import Fastify from 'fastify';
import { pathToFileURL } from 'node:url';
import { registerBlender } from './blender.js';

// Mount only the existing release endpoint in process. Never bind a port or open
// an inventory database, and never emit raw submitted device or account fields.
export async function auditBlender(file: string) {
  if (!file?.endsWith('.sqlite')) throw Error('Expected a local release database');
  const app = Fastify();
  registerBlender(app, file);
  try {
    const keys = new Set<string>();
    let pages = 0, submissions = 0, offset = 0;
    let first: string | undefined;
    for (;;) {
      const response = await app.inject('/api/benchmarks/blender?offset=' + offset);
      if (response.statusCode !== 200) throw Error('Unavailable Blender edition');
      const { release, comparison, total, items, offset: start } = response.json();
      const signature = JSON.stringify([release, comparison, total]);
      first ??= signature;
      if (first !== signature || start !== offset || !Number.isInteger(total) || total < 1 ||
          total > release.eligible || items.length !== Math.min(30, total - offset))
        throw Error('Inconsistent Blender page');
      pages++;
      for (const row of items) {
        const key = JSON.stringify([row.device, row.version, row.platform, row.backend]);
        if (keys.has(key) || !Number.isInteger(row.submissions) || row.submissions < 1 ||
            ![row.monster, row.junkshop, row.classroom].every(n => Number.isFinite(n) && n > 0))
          throw Error('Invalid workload group');
        keys.add(key);
        submissions += row.submissions;
      }
      offset += items.length;
      if (offset < total) continue;
      if (submissions !== release.eligible || comparison.shared + comparison.releaseOnly !== submissions ||
          comparison.shared + comparison.sampleOnly !== comparison.sample ||
          comparison.identical + comparison.changed !== comparison.shared ||
          (comparison.sameArchive && (comparison.changed || comparison.sampleOnly)))
        throw Error('Release totals or pinned sample mismatch');
      return { release, comparison, pages, cohorts: keys.size, submissions, excluded: release.scanned - submissions,
        workloads: { monster: submissions, junkshop: submissions, classroom: submissions } };
    }
  } finally { await app.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await auditBlender(process.argv[2] ?? ''))); }
  catch { console.error('Unable to reconcile local Blender release'); process.exitCode = 1; }
}
