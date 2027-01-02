import { registerHealthExport } from './health-export.js';
import { registerMatrix } from './matrix.js';
import { registerBlender } from '../benchmarks/blender.js';
import { archiveVersion, loadWeeks } from '../market/refresh.mjs';
import { referenceIndex } from './reference.js';
import { validRequest, type Request as BenchmarkRequest } from '../benchmarks/report.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { precision } from '../valuation/cost.js';
import { destinationPattern } from '../valuation/inputs.js';
import { ValuationBudget } from '../valuation/evidence-store.js';
import { StaleValuation, type Comparison } from '../valuation/report.js';
import { RestartPage, type Ledger, type PageFilters } from './ledger.js';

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
      consistent: { type: 'integer', enum: [1] },
      before: { type: 'string', maxLength: 128, pattern: '^([0-9]{1,15}:[1-9][0-9]{0,14}|v1:[a-zA-Z0-9:_-]+)$' },
      since: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
      until: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    },
    additionalProperties: false,
  },
};

function sendPage(reply: FastifyReply, read: () => ReturnType<Ledger['inventory']>) {
  reply.header('Cache-Control', 'no-store');
  try { return read(); }
  catch (error) {
    if (error instanceof RestartPage) return reply.code(409).send({ error: error.message, restart: true });
    throw error;
  }
}

export function registerInventory(app: FastifyInstance, ledger: Ledger, marketFolder?: string | null) {
  registerBlender(app);
  registerMatrix(app, ledger.matrix);
  const capture = registerHealthExport(app,ledger.matrix);
  let version: string | undefined;
  let index: ReturnType<typeof referenceIndex> | undefined;
  const references = () => {
    const current = archiveVersion(marketFolder);
    if (!index || current !== version) {
      index = referenceIndex(loadWeeks(marketFolder).weeks);
      version = current;
    }
    return index;
  };
  app.get('/api/collection/health', async (_, reply) => {
    reply.header('Cache-Control', 'no-store');
    try { return capture(await ledger.measure()); }
    catch { return reply.code(503).send({ error: 'Inventory measurement unavailable' }); }
  });
  app.get('/api/collection/reference-coverage', async () => references().coverage);
  const positiveId = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
  app.get<{ Params: { id: number }; Querystring: { observationId: number; field: string } }>('/api/inventory/:id/trace', {
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: positiveId } },
      querystring: { type: 'object', required: ['observationId','field'], additionalProperties: false,
        properties: { observationId: positiveId, field: { type:'string', pattern:'^[A-Za-z][a-zA-Z0-9._]{0,79}$' } } },
    },
  }, async (req,reply) => {
    reply.header('Cache-Control','no-store');
    const result=ledger.trace(req.params.id,req.query.observationId,req.query.field);
    if ('error' in result) return reply.code(result.error==='changed'?409:result.error==='unsupported'?400:404).send(result);
    return result;
  });
  app.get<{ Params: { id: number }; Querystring: { observationId: number } }>('/api/inventory/:id/timeline', {
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: positiveId } },
      querystring: { type: 'object', required: ['observationId'], additionalProperties: false,
        properties: { observationId: positiveId } },
    },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const subject = ledger.timeline(req.params.id);
    if (!subject) return reply.code(404).send({ error: 'Unknown offer' });
    if (req.query.observationId !== subject.observationId) {
      return reply.code(409).send({ error: 'Observation changed. Refresh inventory.' });
    }
    return subject;
  });

  app.get<{ Params: { id: number }; Querystring: { observationId: number } }>('/api/inventory/:id/reference', {
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: positiveId } },
      querystring: { type: 'object', required: ['observationId'], additionalProperties: false,
        properties: { observationId: positiveId } },
    },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const subject = ledger.catalog.referenceSubject(req.params.id);
    if (!subject) return reply.code(404).send({ error: 'Unknown offer' });
    if (req.query.observationId !== subject.observationId) {
      return reply.code(409).send({ error: 'Observation changed. Refresh inventory.' });
    }
    const result = subject.automatic ? references().match(subject.snapshot, subject.observedMs)
      : { status: 'review', reason: 'catalog_review' };
    return { offerId: req.params.id, observationId: subject.observationId, ...result };
  });

  app.get<{ Querystring: PageFilters }>('/api/inventory', { schema: filters }, async (req, reply) =>
    sendPage(reply, () => ledger.inventory(req.query)));
  app.get<{ Params: { id: number }; Querystring: PageFilters }>('/api/inventory/:id/history', {
    schema: {
      ...filters,
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
      },
    },
  }, async (req, reply) => sendPage(reply, () => ledger.history(req.params.id, req.query)));

  app.get<{ Params: { id: number }; Querystring: Comparison }>('/api/inventory/:id/valuation', {
    schema: {
      params: { type: 'object', required: ['id'], properties: {
        id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      } },
      querystring: {
        type: 'object', additionalProperties: false,
        required: ['currency', 'destination', 'quantity', 'from', 'through'],
        properties: {
          currency: { type: 'string', pattern: '^[A-Z]{3}$' },
          destination: { type: 'string', pattern: destinationPattern.source },
          quantity: { type: 'integer', minimum: 1, maximum: 1000 },
          from: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
          through: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
          cursor: { type: 'string', maxLength: 60, pattern: '^[a-f0-9-]{36}:[0-9]{1,10}$' },
        },
      },
    },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.query.from > req.query.through || precision(req.query.currency) === null) {
      return reply.code(400).send({ error: 'Invalid currency or time window' });
    }
    try {
      const result = ledger.compare(req.params.id, req.query);
      return result ?? reply.code(404).send({ error: 'Unknown offer' });
    } catch (error) {
      if (error instanceof StaleValuation) return reply.code(409).send({ error: 'Restart valuation.', restart: true });
      if (error instanceof ValuationBudget) return reply.code(422).send({ error: 'Choose a narrower valuation window.' });
      throw error;
    }
  });

  app.get<{ Querystring: { days?: number } }>('/api/collection/quality', {
    schema: { querystring: {
      type: 'object', properties: { days: { type: 'integer', enum: [1, 7, 30] } }, additionalProperties: false,
    } },
  }, async (req) => ledger.quality(req.query.days));

  app.get('/api/benchmarks', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { workloads: ledger.benchmarks.workloads() };
  });
  app.get<{ Querystring: BenchmarkRequest }>('/api/benchmarks/compare', {
    schema: { querystring: {
      type: 'object', required: ['workload', 'currency', 'destination', 'basis', 'days'],
      additionalProperties: false, properties: {
        workload: { type: 'string', minLength: 1, maxLength: 100 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        destination: { type: 'string', pattern: destinationPattern.source },
        basis: { type: 'string', enum: ['item', 'delivered'] },
        days: { type: 'integer', enum: [1, 7, 30, 90, 365] },
      },
    } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!validRequest(req.query)) return reply.code(400).send({ error: 'Invalid benchmark query' });
    return ledger.benchmarkReport(req.query);
  });

  app.get('/api/collection/runs', async () => ({ runs: ledger.recentRuns() }));
  app.get<{ Querystring: { range: '24h'|'30d'|'365d' } }>('/api/collection/trends', {
    schema: { querystring: { type: 'object', additionalProperties: false, required: ['range'],
      properties: { range: { type: 'string', enum: ['24h','30d','365d'] } } } },
  }, async (req, reply) => {
    reply.header('Cache-Control','no-store');
    return ledger.trends(req.query.range);
  });
  app.get('/api/collection/summary', async () => ledger.summary());
}
