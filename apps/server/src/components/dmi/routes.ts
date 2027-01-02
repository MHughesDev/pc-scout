import type { FastifyInstance } from 'fastify';
import { projects } from './intake.js';
import { groups } from './tables.js';
import { searchEdition, type Query } from './snapshot.js';

export function dmiRoutes(app: FastifyInstance) {
  let search: ReturnType<typeof searchEdition> | undefined;
  app.get<{ Querystring: Query }>('/api/components/dmi', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      source: { type: 'string', enum: projects }, group: { type: 'string', enum: groups },
      q: { type: 'string', maxLength: 100 }, offset: { type: 'integer', minimum: 0, maximum: 10_000 },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
    } } },
  }, async (request, reply) => {
    try { search ??= searchEdition(); }
    catch { return reply.code(503).send({ error: 'Hardware summary unavailable' }); }
    try { return search(request.query); }
    catch { return reply.code(400).send({ error: 'Invalid summary query' }); }
  });
}
