import { isAbsolute } from 'node:path';
import { localServer } from '../../access.js';
import { prepareRetailImport, RetailImportError } from '../retail-import.js';
import { saveRetailImport } from '../retail-file.js';
import { authenticate, bindings, maxBytes } from './contract.js';

const reject = { error: 'delivery_rejected' };

/** Dedicated loopback service. Never installed on the normal inventory API. */
export function merchantReceiver(env: NodeJS.ProcessEnv, clock = Date.now) {
  const database = env.PC_SCOUT_DB;
  if (!database || !isAbsolute(database)) throw Error('Expected an explicit persistent inventory');
  const routes = bindings(env, clock());
  const app = localServer();
  app.server.maxConnections = 8;
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: maxBytes },
    (_request, body, done) => done(null, body));
  app.post<{ Body: Buffer }>('/v1/merchant/:source/:supplier/:kind', {
    bodyLimit: maxBytes,
    onRequest: async (req, reply) => {
      if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined ||
          req.headers['content-encoding'] !== undefined || req.headers['content-type'] !== 'application/octet-stream') {
        return reply.code(415).send(reject);
      }
      if (!routes.has(req.url)) return reply.code(401).send(reject);
    },
  }, async (request, reply) => {
    const route = routes.get(request.url)!;
    const now = clock();
    const auth = authenticate(route, request.url, request.headers, request.body, now);
    if (!auth) return reply.code(401).send(reject);
    let batch;
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(request.body);
      batch = prepareRetailImport({ ...route.scope, 'observed-at': auth.observed }, text, now);
    } catch {
      return reply.code(422).send(reject);
    }
    try {
      const result = saveRetailImport(batch, true, database, (row, previous) => {
        for (const field of ['mpn', 'gtin', 'sku', 'asin'] as const) {
          const current = row.identifiers?.[field], prior = previous.identifiers?.[field];
          if (prior && current !== prior) throw new RetailImportError('identity_changed');
        }
      }, () => {
        if (!auth.valid(clock())) throw new RetailImportError('expired');
      });
      return reply.code(result.status === 'stored' ? 201 : 200).send({
        status: result.status, accepted: result.accepted, observed: result.observed,
      });
    } catch (error) {
      if (error instanceof RetailImportError) return reply.code(error.message === 'expired' ? 401 : 409).send(reject);
      return reply.code(503).header('Retry-After', '30').send({ error: 'inventory_unavailable' });
    }
  });
  return app;
}
