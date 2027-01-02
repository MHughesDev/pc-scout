import type { Alerts } from '../alerts/inbox.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { InvalidSearch, SearchConflict, type SavedSearches } from './repository.js';

const local = new Set(['localhost', '127.0.0.1', '[::1]']);

function trusted(req: FastifyRequest) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip)
    || req.headers['x-pc-scout'] !== 'local' || !local.has(req.hostname.toLowerCase())) return false;
  if (!req.headers.origin) return true;
  try {
    const url = new URL(req.headers.origin);
    return ['http:', 'https:'].includes(url.protocol) && local.has(url.hostname);
  } catch { return false; }
}

export function registerSavedSearches(
  app: FastifyInstance, saved: SavedSearches, workerEnabled: boolean, cancel: (id: string) => void = () => {}, alerts?: Alerts,
) {
  app.register(async routes => {
    routes.addHook('onRequest', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!trusted(req)) return reply.code(403).send({ error: 'Local access required' });
    });
    routes.setErrorHandler((error, _req, reply) => {
      if (error instanceof SearchConflict) return reply.code(409).send({ error: error.message });
      if (error instanceof InvalidSearch || (error instanceof Error && 'statusCode' in error && Number(error.statusCode) < 500)) {
        return reply.code(400).send({ error: 'Invalid saved search' });
      }
      return reply.code(503).send({ error: 'Saved searches unavailable' });
    });
    if (alerts) {
      routes.get<{ Params: { id: string } }>('/:id/alerts', async req => alerts.settings(req.params.id));
      routes.put<{ Params: { id: string } }>('/:id/alerts', { bodyLimit: 2048 }, async req =>
        alerts.configure(req.params.id, req.body));
      routes.post('/inbox/replay', async () => alerts.replay());
      routes.get<{ Querystring: { before?: string } }>('/inbox', async req => alerts.page(req.query.before));
      routes.post<{ Params: { eventId: string } }>('/inbox/:eventId/read', async (req, reply) => {
        if (!/^[1-9]\d{0,15}$/.test(req.params.eventId)) throw new InvalidSearch();
        alerts.markRead(Number(req.params.eventId));
        return reply.code(204).send();
      });
    }
    routes.get<{ Querystring: { limit?: string; offset?: string } }>('/', async req => ({
      ...saved.list(Number(req.query.limit ?? 50), Number(req.query.offset ?? 0)), workerEnabled,
    }));
    routes.post('/', { bodyLimit: 24_576 }, async (req, reply) => {
      const result = saved.save(req.body);
      return reply.code(201).send(result);
    });
    routes.put<{ Params: { id: string } }>('/:id', { bodyLimit: 24_576 }, async req => {
      const result = saved.save(req.body, req.params.id);
      cancel(req.params.id);
      return result;
    });
    routes.post<{ Params: { id: string }; Querystring: { revision?: string } }>('/:id/pause', async (req, reply) => {
      saved.pause(req.params.id, Number(req.query.revision));
      cancel(req.params.id);
      return reply.code(204).send();
    });
    routes.delete<{ Params: { id: string }; Querystring: { revision?: string } }>('/:id', async (req, reply) => {
      saved.delete(req.params.id, Number(req.query.revision));
      cancel(req.params.id);
      return reply.code(204).send();
    });
  }, { prefix: '/api/saved-searches' });
}
