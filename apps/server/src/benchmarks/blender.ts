import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';

type Query = { q?: string; offset?: number };
function catalog(db: DatabaseSync) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
  if (db.prepare('PRAGMA application_id').get()?.application_id !== 0x50434258) throw new Error('Unknown database');
  const release = db.prepare('SELECT sha256,published,scanned,eligible FROM release WHERE id=1 AND format=1 AND complete=1').get();
  if (!release || !/^[a-f0-9]{64}$/.test(String(release.sha256)) ||
      !/^\d{4}-\d\d-\d\d$/.test(String(release.published)) ||
      !(Number(release.scanned) >= Number(release.eligible) && Number(release.eligible) > 0 && Number(release.scanned) <= 600_000) ||
      db.prepare('SELECT count(*) AS n FROM runs').get()?.n !== release.eligible ||
      db.prepare('SELECT sum(submissions) AS n FROM cohorts').get()?.n !== release.eligible) throw new Error('Incomplete release');

  // Compare on the current shipped sample. No join to inventory, pricing or products.
  const sample = JSON.parse(readFileSync(new URL('../../../web/src/data/blender-sample.json', import.meta.url), 'utf8'));
  const compared = db.prepare(`SELECT count(*) AS shared, coalesce(sum(
      r.device=json_extract(s.value,'$[1]') AND r.version=json_extract(s.value,'$[2]') AND
      r.platform=json_extract(s.value,'$[3]') AND r.backend=json_extract(s.value,'$[4]') AND
      r.utc=json_extract(s.value,'$[5]') AND r.score=json_extract(s.value,'$[6]')),0) AS identical
    FROM json_each(?) s JOIN runs r ON r.uid=json_extract(s.value,'$[0]')`).get(JSON.stringify(sample.rows))!;
  const comparison = { sampleDate: sample.date, sample: sample.rows.length, shared: compared.shared,
    identical: compared.identical, changed: Number(compared.shared) - Number(compared.identical),
    sampleOnly: sample.rows.length - Number(compared.shared), releaseOnly: Number(release.eligible) - Number(compared.shared),
    sameArchive: sample.sha256 === release.sha256 };
  const filter = "FROM cohorts WHERE ? = '' OR instr(lower(device||' '||version||' '||platform||' '||backend),lower(?))>0";
  const count = db.prepare('SELECT count(*) AS n ' + filter);
  const page = db.prepare(`SELECT device,version,platform,backend,submissions,monster,junkshop,classroom,lowest,average,highest
    ${filter} ORDER BY device,version,platform,backend LIMIT 30 OFFSET ?`);
  return ({ q = '', offset = 0 }: Query) => ({ available: true, release, comparison, offset,
    total: count.get(q, q)!.n, items: page.all(q, q, offset) });
}

export function registerBlender(app: FastifyInstance, file = process.env.PC_SCOUT_BLENDER_DB) {
  let db: DatabaseSync | undefined;
  let view: ReturnType<typeof catalog> | undefined;
  app.addHook('onClose', async () => db?.close());
  app.get<{ Querystring: Query }>('/api/benchmarks/blender', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 100 }, offset: { type: 'integer', minimum: 0, maximum: 600_000 },
    } } },
  }, async (req, reply) => {
    if (!file) return { available: false };
    try {
      if (!view) {
        db = new DatabaseSync(file, { readOnly: true });
        view = catalog(db);
      }
      return view(req.query);
    } catch {
      db?.close();
      db = view = undefined;
      return reply.code(503).send({ error: 'Incomplete or unreadable Blender release' });
    }
  });
}
