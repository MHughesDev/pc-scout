import type { FastifyInstance } from 'fastify';
import type { Ledger, PageFilters } from './ledger.js';

const filters = {
  querystring: {
    type: 'object',
    properties: {
      q: { type: 'string', maxLength: 120 },
      kind: { type: 'string', enum: ['pc', 'part'] },
      category: { type: 'string', maxLength: 64 },
      provider: { type: 'string', maxLength: 100 },
      condition: { type: 'string', maxLength: 40 },
      format: { type: 'string', maxLength: 40 },
      before: { type: 'string', pattern: '^[0-9]{1,15}:[1-9][0-9]{0,14}$' },
      since: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
      until: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    },
    additionalProperties: false,
  },
};

export function registerInventory(app: FastifyInstance, ledger: Ledger) {
  app.get<{ Querystring: PageFilters }>('/api/inventory', { schema: filters }, async (req) => ledger.inventory(req.query));
  app.get<{ Params: { id: number }; Querystring: PageFilters }>('/api/inventory/:id/history', {
    schema: {
      ...filters,
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
      },
    },
  }, async (req) => ledger.history(req.params.id, req.query));

  app.get<{ Querystring: { days?: number } }>('/api/collection/quality', {
    schema: { querystring: {
      type: 'object', properties: { days: { type: 'integer', enum: [1, 7, 30] } }, additionalProperties: false,
    } },
  }, async (req) => ledger.quality(req.query.days));

  app.get('/api/collection/runs', async () => ({ runs: ledger.recentRuns() }));
  app.get('/api/collection/summary', async () => ledger.summary());
}
