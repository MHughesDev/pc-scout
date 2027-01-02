// Metadata only. No domain overrides, network, credentials or distribution actions.
import { pathToFileURL } from 'node:url';

const usage = 'Usage: node scripts/registry-preview.mjs <registry|card|catalog>';
const endpoint = 'https://mcp.example.com/mcp';
const schemas = 'https://static.modelcontextprotocol.io/schemas/';

export function registryPreview(kind) {
  // The server card describes capabilities in prose. Actual tools come from tools/list.
  const server = {
    name: 'com.example/pc-scout',
    title: 'PC Scout (private preview)',
    description: 'Paid OAuth access. Compare supplied US PC quotes and look up dated US part prices.',
    version: '0.1.0',
    remotes: [{ type: 'streamable-http', url: endpoint }],
  };
  switch (kind) {
    case 'registry':
      return { $schema: schemas + '2025-12-11/server.schema.json', ...server };
    case 'card':
      return {
        $schema: schemas + 'v1/server-card.schema.json',
        ...server,
        _meta: {
          'com.pulsemcp/remotes': [{ url: endpoint, authentication: 'oauth', cost: 'paid' }],
        },
      };
    case 'catalog':
      return {
        specVersion: '1.0',
        entries: [{
          identifier: 'urn:air:example.com:mcp:pc-scout',
          type: 'application/mcp-server-card+json',
          url: endpoint + '/server-card',
        }],
      };
    default:
      throw Error(usage);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw Error(usage);
    const preview = registryPreview(process.argv[2]);
    console.error('Private preview only. No public PC Scout endpoint. Do not publish.');
    console.log(JSON.stringify(preview, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
