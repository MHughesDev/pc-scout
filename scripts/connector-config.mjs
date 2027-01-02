// Offline previews only. Never load a user's configuration or start a client.
import { pathToFileURL } from 'node:url';

const usage = 'Usage: node scripts/connector-config.mjs <claude-code|codex|chatgpt|vscode> [https://hostname/mcp]';
const example = 'https://mcp.example.com/mcp';

function checkEndpoint(endpoint) {
  // Match the original string. URL parsing would silently normalize some unsafe inputs.
  const host = typeof endpoint === 'string' && /^https:\/\/([a-z0-9.-]{1,253})\/mcp$/.exec(endpoint)?.[1];
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (!host || !/\.[a-z]{2,63}$/.test(host) || !host.split('.').every(part => label.test(part)) ||
      /\.(localhost|local|internal|lan|home|arpa)$/.test(host)) {
    throw Error('Expected a lowercase HTTPS domain with exactly /mcp and no credentials, port, query or fragment.');
  }
}

export function renderConfig(client, endpoint = example) {
  checkEndpoint(endpoint);
  const servers = { 'pc-scout': { type: 'http', url: endpoint } };
  switch (client) {
    case 'claude-code':
      return JSON.stringify({ mcpServers: servers }, null, 2);
    case 'vscode':
      return JSON.stringify({ servers }, null, 2);
    case 'codex':
      return [
        '[mcp_servers.pc-scout]',
        'url = "' + endpoint + '"',
        'auth = "oauth"',
        'enabled_tools = ["compare_offers", "get_price_history"]',
      ].join('\n');
    case 'chatgpt':
      // ChatGPT's custom MCP form has no configuration file import.
      return [
        'Name: PC Scout',
        'Description: Compare supplied US computer hardware quotes and look up dated US prices by part number.',
        'Server URL: ' + endpoint,
        'Authentication: OAuth',
      ].join('\n');
    default:
      throw Error(usage);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 2) throw Error(usage);
    const preview = renderConfig(...args);
    console.error('Offline preview only. PC Scout has no public MCP service yet.');
    console.log(preview);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
