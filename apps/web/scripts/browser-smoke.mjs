// Run against the production build, the Vite preview proxy and a disposable
// Fastify process. No personal browser profile, configured DB or seller access.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { check } from './journey.mjs';

const host = '127.0.0.1';
const webRoot = fileURLToPath(new URL('../', import.meta.url));
const serverRoot = fileURLToPath(new URL('../../server/', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function port() {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, 'listening');
  const value = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return value;
}

async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  const done = once(child, 'exit');
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
  try { await done; } finally { clearTimeout(timer); }
}

async function smoke() {
  const { preview } = await import('vite');
  const dir = await mkdtemp(join(tmpdir(), 'pc-scout-smoke-'));
  const endpoint = '/' + randomUUID();
  let api, web, chrome, timer;
  try {
    const apiPort = await port();
    const base = 'http://' + host + ':' + apiPort;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|HOME|USERPROFILE|SYSTEMROOT|COMSPEC|TEMP|TMP|TMPDIR|LANG)$/i.test(key)));
    api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      cwd: serverRoot, stdio: 'inherit', env: {
        ...env, PORT: String(apiPort), PC_SCOUT_MODE: 'fixtures', PC_SCOUT_HOST: host,
        PC_SCOUT_DB: ':memory:', PC_SCOUT_MARKET_DIR: join(dir, 'market'), LOG_LEVEL: 'error',
      },
    });
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      if (api.exitCode !== null) throw new Error('Fixture server exited');
      const status = await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) }).then(r => r.json()).catch(() => null);
      if (status?.mode === 'fixtures' && status.inventory?.persistent === false) { ready = true; break; }
      await sleep(100);
    }
    if (!ready) throw new Error('Fixture server did not become ready');

    const { promise, resolve, reject } = Promise.withResolvers();
    // This test-only route is outside dist and is never part of a release.
    const driver = {
      name: 'pc-scout-smoke',
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== endpoint) return next();
          if (req.method === 'GET') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end('<!doctype html><iframe src="/" width="1280" height="840"></iframe><script>(' +
              check.toString() + ')()</script>');
            return;
          }
          if (req.method !== 'POST') { res.writeHead(405).end(); return; }
          let result = '';
          req.setEncoding('utf8');
          req.on('data', part => { if (result.length < 4096) result += part.slice(0, 4096); });
          req.on('end', () => {
            res.writeHead(204).end();
            if (result === 'passed') resolve();
            else reject(new Error('Browser check failed · ' + result));
          });
        });
      },
    };
    process.env.PC_SCOUT_API = base;
    web = await preview({ root: webRoot, plugins: [driver], preview: {
      host, port: await port(), strictPort: true, open: false,
    } });
    const address = 'http://' + host + ':' + web.httpServer.address().port;
    chrome = spawn(process.env.PC_SCOUT_CHROME || 'google-chrome', [
      '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      '--disable-sync', '--disable-extensions', '--user-data-dir=' + join(dir, 'browser'),
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', address + endpoint,
    ], { stdio: ['ignore', 'ignore', 'inherit'] });
    chrome.once('error', reject);
    chrome.once('exit', code => reject(new Error('Browser exited before reporting · ' + code)));
    timer = setTimeout(() => reject(new Error('Browser test timed out')), 45_000);
    await promise;
    console.log('PC Scout browser passed · Market, Sources, Inventory, Benchmarks, saved searches and alerts');
  } finally {
    clearTimeout(timer);
    await stop(chrome);
    if (web) {
      web.httpServer.closeAllConnections();
      await new Promise(resolve => web.httpServer.close(resolve));
    }
    await stop(api);
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.argv.includes('--run') || (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_OS === 'Linux')) {
  await smoke();
}
