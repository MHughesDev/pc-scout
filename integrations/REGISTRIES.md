# PC Scout registry previews

**Private rehearsal only. Do not publish.** No public endpoint, registry entry or verified domain exists for this preview. The [release decision](../docs/READINESS.md) holds hosting and redistribution. The proposed service requires OAuth and an active paid PC Scout subscription. Discovery metadata would be public. Subscriber data and tool access stay private.

## Inspect the three documents

Run from the repository root with Node 22.13 or later. Each command prints a single JSON document to standard output, with a separate warning on standard error. The generator accepts only the three selectors below. It cannot change domains, read credentials, write files, contact a service or submit a listing.

```sh
node scripts/registry-preview.mjs registry
node scripts/registry-preview.mjs card
node scripts/registry-preview.mjs catalog
node --test scripts/registry-preview.test.mjs
```

| Selector | Preview target | Fields and purpose |
| --- | --- | --- |
| `registry` | MCP Registry `server.json` | A single Streamable HTTP remote at `https://mcp.example.com/mcp`. The [registry schema](https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json) allows a description up to 100 characters. The [remote publishing guide](https://modelcontextprotocol.io/registry/remote-servers) permits omitting local packages. |
| `card` | `https://mcp.example.com/mcp/server-card` | The [v1 card schema](https://github.com/modelcontextprotocol/ext-server-card/blob/main/schema.json) describes the same remote. [PulseMCP](https://www.pulsemcp.com/submit) reads `_meta["com.pulsemcp/remotes"]` from an owner-confirmed card. The URL must match exactly. The preview declares `authentication: oauth` and `cost: paid`. |
| `catalog` | `https://example.com/.well-known/ai-catalog.json` | [Domain discovery](https://github.com/modelcontextprotocol/ext-server-card/blob/main/docs/discovery.md) links one server card by URL. The catalog uses `application/ai-catalog+json`. The linked card uses `application/mcp-server-card+json`. |

The [server card specification](https://github.com/modelcontextprotocol/ext-server-card) reserves tool discovery for the running server. Both descriptions summarize the first two [read-only tools](../apps/connector/src/tools.ts). After sign-in, check that `tools/list` returns only `compare_offers` for supplied quotes and `get_price_history` for exact part numbers. Use the [acceptance prompts](README.md#copyable-acceptance-prompts). Neither tool establishes stock, sales or permission to redistribute source data.

## Before any separate release decision

1. Choose an owned domain. Replace the example namespace and catalog identifier together in a separately reviewed release artifact. Reconcile the local server name `pc-scout` with the namespaced card name and confirm version parity. The reserved example domain cannot establish ownership.
2. Obtain release and data rights approval. Verify public HTTPS reachability, OAuth discovery, entitlement enforcement and revocation on the intended server. The [current gateway](../apps/connector/src/lambda.ts) handles tool requests. It does not serve these discovery documents. A private network endpoint cannot qualify for the public MCP Registry.
3. Recheck the [registry quickstart](https://modelcontextprotocol.io/registry/quickstart) and the evolving card schema. Review the production documents against the current schemas and live responses. Confirm the catalog and card can be read independently without exposing account data. Registry namespace verification alone cannot establish URL ownership.
4. Treat MCP Registry and PulseMCP as separate publication decisions. PulseMCP checks the domain and writes its own listing copy. Local tests verify structure, cross-document consistency and rejection of overrides. They establish no approval, ranking or traffic.
