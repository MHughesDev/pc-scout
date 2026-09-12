# PC Scout

One search box. Every provider. Fully-assembled PCs (new, used, refurbished,
or broken) and every part category, aggregated live across a free-first
catalog of 100+ marketplaces, classifieds, refurbishers, retailers, and
storefronts, normalized into one comparable schema, deduped across sources,
and ranked — all streamed to the UI as it happens.

See [`docs/SPEC.md`](docs/SPEC.md) for the full design and
[`docs/PROVIDERS.md`](docs/PROVIDERS.md) for the provider catalog.

## Packages

| | |
|---|---|
| `packages/core` | Zero-I/O domain model: taxonomy, spec parser, normalization, dedupe, ranking, facet schema |
| `packages/providers` | HTTP runtime (rate limits, retries, circuit breaker, robots.txt) + transports (Shopify/Woo/RSS/JSON-LD/REST) + the provider catalog |
| `packages/engine` | Fan-out orchestrator: runs a search across every applicable provider, streams typed events |
| `apps/server` | Fastify API — `POST /api/search` + SSE stream, facets, provider list, `doctor` CLI |
| `apps/web` | The search UI |

## Quick start

```bash
pnpm install
pnpm dev            # server on :8787, web on :5173
```

Open http://localhost:5173. By default the system runs in **fixture mode**
(`PC_SCOUT_MODE=fixtures`, the default) so the entire pipeline — fan-out,
normalization, spec parsing, dedupe, ranking, streaming — works with zero
network access and zero credentials, generating a realistic, deterministic
corpus across the full provider catalog. Real provider credentials (all
free — see `docs/PROVIDERS.md`) can be set via env vars to enable live
adapters; set `PC_SCOUT_MODE=live` to use them.

```bash
pnpm doctor                        # probe every provider's reachability
pnpm doctor --provider=ebay-us      # probe one
```

## Status

**v1 — Search** is complete and functional: PC and Parts search modes, the
full facet schema from the spec, live multi-provider fan-out with a status
rail, cross-provider dedupe, and grid/list results.

**Benchmarks is v2** — not built. The data model already reserves
`perfIndex` and a spec-signature key so it can attach later without
touching the search schema.
