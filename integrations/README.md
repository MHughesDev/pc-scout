# PC Scout connector previews

**No public endpoint or directory listing is available.** The [connector](../apps/connector/src/tools.ts) supports offline tests. The [release decision](../docs/READINESS.md) still holds hosting and redistribution. Do not point a client at the local shopping application or paste private quotes into an assistant.

## Render without connecting

From the repository root with Node 22.13 or newer, run any example below. The script prints a preview to standard output and a warning to standard error. It makes no requests, launches no clients and changes no settings.

```sh
node scripts/connector-config.mjs claude-code
node scripts/connector-config.mjs codex
node scripts/connector-config.mjs chatgpt
node scripts/connector-config.mjs vscode https://mcp.example.com/mcp
node --test scripts/connector-config.test.mjs
```

All examples use a placeholder. The optional second argument accepts a lowercase ASCII DNS name over HTTPS with the exact path `/mcp`. Omit credentials, ports, parameters and fragments. Syntax checks cannot establish domain ownership or verify a server. Never supply a secret to this command.

## Client setup after release approval

Use only an independently verified PC Scout endpoint with Streamable HTTP and per-user OAuth. Merge new entries into existing configuration without overwriting other servers. Review each permission request. The expected read-only tools are `compare_offers` and `get_price_history`.

| Client and official reference | Where the preview belongs |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/mcp) | Project `.mcp.json` uses `mcpServers`. Keep it out of shared source control. For personal setup, use `claude mcp add --transport http --scope user pc-scout <approved-url>` instead of project configuration. Authenticate in `/mcp`. |
| [Codex](https://developers.openai.com/codex/mcp/) | Add the TOML table once to `~/.codex/config.toml`. Use `codex mcp login pc-scout`. Confirm that the tool list matches the allowlist. |
| [ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt) | The preview contains manual form values. Where workspace policy allows, open Plugins → **+** → **Add custom MCP server**. Select the remote URL option and OAuth. Review the warnings, create the private plugin and inspect its tools before installing. [Directory submission](https://developers.openai.com/plugins/deploy/submission) is separate. |
| [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | Open **MCP: Open User Configuration** in the Command Palette. Merge the `servers` object into the editor-managed profile `mcp.json`. Complete the OAuth prompt. Copilot’s portable configuration uses a different schema. |

Before a live pilot, verify [OAuth discovery, client registration and callbacks](https://developers.openai.com/plugins/build/auth) for each host. Test that a revoked grant or inactive subscription yields no account data. The current [gateway](../apps/connector/src/lambda.ts) assumes upstream token validation, checks the read scope and subscriber status, and rejects browser-origin requests. End-to-end client compatibility remains unverified. Sign-up and billing belong on PC Scout’s website. Keep subscription sales and upgrades outside the [OpenAI plugin](https://developers.openai.com/plugins/plugin-guidelines).

## Copyable acceptance prompts

Use these fictional inputs in an approved test session. The first request compares identical quantities of the same item for one US destination. Each charge covers the whole order. Zero means confirmed free and `null` means unknown.

```text
Use PC Scout's compare_offers with this JSON for two identical RAM kits per order, all to the same US address. All amounts are USD cents. Rank complete fixed offers by delivered total, show dollars and explain exclusions. Do not fill in missing charges or place an order.
{"offers":[
  {"id":"A","kind":"fixed","unitCents":5000,"quantity":2,"shipping":600,"tax":800,"fees":0,"duty":0,"premium":0},
  {"id":"B","kind":"fixed","unitCents":5200,"quantity":2,"shipping":0,"tax":800,"fees":0,"duty":0,"premium":0},
  {"id":"C","kind":"fixed","unitCents":4400,"quantity":2,"shipping":null,"tax":700,"fees":0,"duty":0,"premium":0},
  {"id":"D","kind":"bid","unitCents":4000,"quantity":2,"shipping":200,"tax":650,"fees":0,"duty":0,"premium":800}
]}
```

Expect **B at $112**, then **A at $114**. C lacks shipping and D is a bid. No stock, compatibility or condition has been verified.

```text
Use PC Scout's get_price_history for the exact part number below. Report each US observation's date, USD amount, price basis, source and attribution. If unavailable, say so without substituting a similar model. Make no claims about current stock or completed sales.
{"partNumber":"A-1"}
```

The [offline fixture](../apps/connector/test/gateway.test.ts) returns a synthetic daily low of $76.29 on October 10, 2026. Without an approved, unexpired matching edition, expect `unavailable` and an empty series.
