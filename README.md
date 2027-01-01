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

Use Node.js 22.13 or newer (built-in SQLite) with the pinned pnpm version. Install once, then run the offline checks.

```bash
pnpm install --frozen-lockfile
pnpm verify
pnpm dev            # server on :8787, web on :5173
```

Open http://localhost:5173. Demo mode generates examples and never writes observations. For live searches set `PC_SCOUT_MODE=live` in the server environment before starting. The [provider guide](docs/PROVIDERS.md) explains how to check configuration offline with `pnpm doctor` or probe a specific adapter in live mode.

Live observations stay in `~/.pc-scout/inventory.sqlite` across restarts. See [inventory operations](docs/INVENTORY.md) for the HTTP API, backups and privacy. This server is intended for one trusted user on loopback.

## Status

V1 search is in development. A provider registration does not establish live coverage. Check the source, time observed, cost components and listing format before using an offer. Known gaps and the planned V2 benchmarks are tracked in the [master build plan](MASTER_BUILD_PLAN.md).
