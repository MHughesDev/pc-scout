import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';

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
    disableRequestLogging: true,
    bodyLimit: 32 * 1024,
    requestTimeout: 15_000,
    connectionTimeout: 75_000,
  });
  app.server.maxConnections = 64;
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
