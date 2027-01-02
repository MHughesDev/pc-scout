import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { compare } from '../customer/samples.js';

test('public sample only ranks complete, matching, fixed quotes and changes supplier at bulk quantity', () => {
  const one = compare('memory', 1);
  assert.deepEqual(one.map(q => q.total), [9720, 9936, null, null, null]);
  assert.deepEqual(one.slice(2).map(q => q.reason), ['Missing costs', 'Different part', 'Auction bid']);
  const bulk = compare('memory', 2);
  assert.equal(bulk[0]?.seller, 'Vertex');
  assert.equal(bulk[0]?.total, 18360);
  assert.equal(compare('graphics', 1).filter(q => q.total !== null).length, 2);
});

test('browser and store previews share a customer entry with no remote webview origin', () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
  const config = read('capacitor.config.json');
  assert.equal(config.webDir, 'dist-customer');
  assert.equal(config.server, undefined);
  assert.equal(config.android.allowMixedContent, false);
  const manifest = read('customer/public/manifest.webmanifest');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.deepEqual(manifest.icons.map((icon: { sizes: string }) => icon.sizes), ['192x192', '512x512']);
});

test('offline worker only serves its prebuilt public sample and leaves all other requests alone', async () => {
  const origin = 'https://app.example.invalid';
  const listeners = new Map<string, (event: unknown) => void>();
  const removed: string[] = [];
  let installed: Request[] = [];
  let claimed = false;
  const files = ['/index.html', '/assets/sample.js'];
  const source = readFileSync(new URL('../scripts/customer-worker.js', import.meta.url), 'utf8');
  runInNewContext(source.replace('__VERSION__', 'test').replace('__FILES__', JSON.stringify(files)), {
    URL,
    Request: class extends Request {
      constructor(path: string, init: RequestInit) { super(new URL(path, origin), init); }
    },
    self: {
      location: { origin },
      clients: { claim() { claimed = true; } },
      addEventListener: (key: string, callback: (event: unknown) => void) => listeners.set(key, callback),
    },
    caches: {
      keys: async () => ['pc-scout-preview-old', 'pc-scout-preview-test', 'unrelated-app'],
      delete: async (name: string) => removed.push(name),
      open: async () => ({ addAll: (r: Request[]) => { installed = r; }, match: async (path: string) => path }),
    },
  });
  for (const phase of ['install', 'activate']) {
    let pending: Promise<unknown> | undefined;
    listeners.get(phase)!({ waitUntil(value: Promise<unknown>) { pending = value; } });
    assert.ok(pending);
    await pending;
  }
  assert.ok(claimed);
  assert.deepEqual(removed, ['pc-scout-preview-old']);
  assert.deepEqual(Array.from(installed, req => req.url), files.map(file => origin + file));
  assert.ok(installed.every(req => req.credentials === 'omit' && req.redirect === 'error'));
  function request(path: string, options?: RequestInit) {
    let hit: Promise<string> | undefined;
    listeners.get('fetch')!({ request: new Request(new URL(path, origin), options),
      respondWith(r: Promise<string>) { hit = r; } });
    return hit;
  }
  assert.equal(await request('/'), '/index.html');
  assert.equal(await request('/assets/sample.js'), '/assets/sample.js');
  for (const path of ['/account', '/api/quotes', '/mcp', '/?code=private', '/index.html?uid=1',
    'https://third-party.invalid/index.html']) assert.equal(request(path), undefined);
  assert.equal(request('/', { headers: { Authorization: 'Bearer example' } }), undefined);
  assert.equal(request('/', { headers: { Range: 'bytes=0-5' } }), undefined);
  assert.equal(request('/', { method: 'POST' }), undefined);
});
