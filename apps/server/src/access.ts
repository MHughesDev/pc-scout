import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, { LogController } from 'fastify';

export function loopbackHost(host = '127.0.0.1'): string {
  if (host === 'localhost') return '127.0.0.1';
  if (host === '127.0.0.1' || host === '::1') return host;
  throw new Error('PC_SCOUT_HOST must be localhost, 127.0.0.1 or ::1');
}

const peers = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const authority = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const digest = (value: string) => createHash('sha256').update(value).digest();

// One quota per installation. Never key a growing map by client-controlled headers.
function perMinute(capacity: number) {
  const times: number[] = [];
  return (now: number) => {
    while (times.length && times[0]! <= now - 60_000) times.shift();
    if (times.length >= capacity) return Math.ceil((times[0]! + 60_000 - now) / 1000);
    times.push(now);
    return 0;
  };
}

/** One local identity and ledger per server. Even a configured secret never enables remote access. */
export function localServer(options: { token?: string; logLevel?: string; now?: () => number } = {}) {
  const { token, logLevel, now = () => performance.now() } = options;
  if (token !== undefined && !/^[!-~]{32,256}$/.test(token)) {
    throw new Error('PC_SCOUT_ACCESS_TOKEN must contain 32 to 256 printable ASCII characters without spaces');
  }
  const credentials = token ? [
    digest('Bearer ' + token),
    digest('Basic ' + Buffer.from('scout:' + token).toString('base64')),
  ] : [];
  const app = Fastify({
    logger: logLevel ? { level: logLevel } : false,
    logController: new LogController({ disableRequestLogging: true }),
    // Malformed paths can fail in the router before the request hooks execute.
    frameworkErrors(error, _req, reply) {
      const status = error.statusCode === 414 ? 414 : error.statusCode === 400 ? 400 : 500;
      // No matched route or response schema exists at this point.
      reply.raw.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
        .end(JSON.stringify({ error: 'Request rejected' }));
    },
    bodyLimit: 32 * 1024,
    requestTimeout: 15_000,
    connectionTimeout: 75_000,
  });
  app.server.maxConnections = 64;
  // Default messages can echo the full URL, validation inputs or a storage error.
  // Preserve status codes and explicit route responses, never the thrown payload.
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'Unknown route' }));
  app.setErrorHandler((error, _req, reply) => {
    const code = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
    const status = typeof code === 'number' && Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
    return reply.header('Cache-Control', 'no-store').code(status).send({
      error: status >= 500 ? 'Request failed' : 'Invalid request',
    });
  });
  const requests = perMinute(600);
  const searches = perMinute(12);
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { host, origin, authorization, 'sec-fetch-site': site } = req.headers;
    // The Vite proxy preserves Host. Refuse sibling origins on other local ports too.
    if (!peers.has(req.ip) || !host || !authority.test(host) ||
        (origin !== undefined && origin !== 'http://' + host) ||
        (site !== undefined && site !== 'same-origin' && site !== 'none')) {
      return reply.code(403).send({ error: 'Local same-origin requests only' });
    }
    const at = now();
    const delay = requests(at);
    if (delay) return reply.code(429).header('Retry-After', delay).send({ error: 'Request limit reached' });
    if (credentials.length) {
      const supplied = digest(authorization ?? '');
      if (!credentials.some(expected => timingSafeEqual(expected, supplied))) {
        return reply.code(401).header('WWW-Authenticate', 'Basic realm="PC Scout"').send({ error: 'Authentication required' });
      }
    }
    if (req.method === 'POST' && req.routeOptions.url === '/api/search') {
      const wait = searches(at);
      if (wait) return reply.code(429).header('Retry-After', wait).send({ error: 'Search limit reached' });
    }
  });
  return app;
}
