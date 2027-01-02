import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { registryPreview } from './registry-preview.mjs';

const script = fileURLToPath(new URL('./registry-preview.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('registry preview limits metadata to a single remote and a short account prerequisite', () => {
  const server = registryPreview('registry');
  assert.deepEqual(Object.keys(server).sort(), ['$schema', 'description', 'name', 'remotes', 'title', 'version']);
  assert.equal(server.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.equal(server.name, 'com.example/pc-scout');
  assert.match(server.title, /private preview/);
  assert.ok(server.description.length <= 100);
  assert.match(server.description, /Paid OAuth.*supplied US PC quotes.*dated US part prices/);
  assert.equal(server.version, '0.1.0');
  assert.deepEqual(server.remotes, [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }]);
});

test('PulseMCP metadata is exclusive to the card and matches the declared remote', () => {
  const { $schema, _meta, ...shared } = registryPreview('card');
  assert.equal($schema, 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json');
  assert.deepEqual({ ...shared, $schema: registryPreview('registry').$schema }, registryPreview('registry'));
  assert.deepEqual(_meta, {
    'com.pulsemcp/remotes': [{ url: shared.remotes[0].url, authentication: 'oauth', cost: 'paid' }],
  });
});

test('catalog links a server card on the example domain, without a second inline copy', () => {
  const [domain, name] = registryPreview('card').name.split('/');
  const publisher = domain.split('.').reverse().join('.');
  assert.deepEqual(registryPreview('catalog'), {
    specVersion: '1.0',
    entries: [{
      identifier: 'urn:air:' + publisher + ':mcp:' + name,
      type: 'application/mcp-server-card+json',
      url: registryPreview('card').remotes[0].url + '/server-card',
    }],
  });
});

test('CLI prints one JSON document with a separate non-release warning', () => {
  for (const kind of ['registry', 'card', 'catalog']) {
    const result = run(kind);
    assert.equal(result.status, 0);
    assert.match(result.stderr, /Do not publish/);
    assert.deepEqual(JSON.parse(result.stdout), registryPreview(kind));
  }
});

test('CLI accepts no overrides, paths or publication flags and never echoes invalid arguments', () => {
  for (const args of [[], ['--publish'], ['card', 'SECRET'], ['registry', '--url'], ['../SECRET']]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Usage/);
    assert.doesNotMatch(result.stderr, /SECRET/);
  }
});
