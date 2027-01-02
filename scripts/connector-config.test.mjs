import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderConfig } from './connector-config.mjs';

const endpoint = 'https://pc-scout.example.org/mcp';
const script = fileURLToPath(new URL('./connector-config.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('Claude project and VS Code profile JSON use their respective server keys', () => {
  const servers = { 'pc-scout': { type: 'http', url: endpoint } };
  assert.deepEqual(JSON.parse(renderConfig('claude-code', endpoint)), { mcpServers: servers });
  assert.deepEqual(JSON.parse(renderConfig('vscode', endpoint)), { servers });
});

test('Codex restricts the OAuth connection to the two read-only tools', () => {
  assert.equal(renderConfig('codex', endpoint), [
    '[mcp_servers.pc-scout]',
    'url = "https://pc-scout.example.org/mcp"',
    'auth = "oauth"',
    'enabled_tools = ["compare_offers", "get_price_history"]',
  ].join('\n'));
});

test('ChatGPT outputs custom server form fields, without a client secret', () => {
  assert.match(renderConfig('chatgpt', endpoint),
    /^Name: PC Scout\nDescription: [^\n]+\nServer URL: https:\/\/pc-scout\.example\.org\/mcp\nAuthentication: OAuth$/);
});

test('rejects credentials, noncanonical URLs, local targets and injected config', () => {
  for (const value of [
    null, '', 7, ['https://example.com/mcp'], 'http://example.com/mcp',
    'https://me:SECRET@example.com/mcp', 'https://example.com:443/mcp',
    'https://example.com/../mcp', 'https://example.com/%6dcp', 'https://example.com/mcp/',
    'https://example.com/mcp?token=SECRET', 'https://example.com/mcp#', 'https://example.com/mcp?',
    'https://localhost/mcp', 'https://foo.localhost/mcp', 'https://127.0.0.1/mcp',
    'https://[::1]/mcp', 'https://example..com/mcp', 'https://-example.com/mcp',
    'https://' + 'a'.repeat(64) + '.com/mcp', endpoint + '\n', ' ' + endpoint,
    'https://foo\n.example.com/mcp', endpoint + '"\ncommand = "SECRET"',
  ]) {
    assert.throws(() => renderConfig('codex', value), /^Error: Expected a lowercase HTTPS/);
  }
});

test('CLI keeps the warning separate from usable output and defaults to a placeholder', () => {
  const result = run('vscode');
  assert.equal(result.status, 0);
  assert.match(result.stderr, /Offline preview only/);
  assert.equal(JSON.parse(result.stdout).servers['pc-scout'].url, 'https://mcp.example.com/mcp');
  assert.equal(run('codex', endpoint).stdout, renderConfig('codex', endpoint) + '\n');
});

test('invalid CLI usage yields neither configuration nor echoed secrets', () => {
  for (const args of [[], ['SECRET'], ['chatgpt', endpoint, 'SECRET'], ['codex', endpoint + '?key=SECRET']]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /SECRET/);
  }
});
