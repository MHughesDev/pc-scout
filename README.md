# PC Scout

PC Scout aims to compare complete computers and parts across retailers, marketplaces, classifieds and auction sites, including used and broken hardware. It currently ships as a search prototype with generated examples and a partially connected provider catalog.

Start with the [master build plan](MASTER_BUILD_PLAN.md) for the implementation sequence and acceptance criteria. The [search specification](docs/SPEC.md) and [provider research](docs/PROVIDERS.md) include future work.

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

V1 search is in development. A provider registration does not establish live coverage. Check the source, time observed, cost components and listing format before using an offer. Known gaps and the planned V2 benchmarks are tracked in the [master build plan](MASTER_BUILD_PLAN.md).
