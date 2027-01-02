# PC Scout

PC Scout aims to compare complete computers and parts across retailers, marketplaces, classifieds and auction sites, including used and broken hardware. It includes local price history, source diagnostics and a partially connected provider catalog. The opening Market tab uses real dated prices. Search defaults to generated examples.

Start with the [master build plan](MASTER_BUILD_PLAN.md) for the implementation sequence and acceptance criteria. The [current API and webhook plan](docs/plan/AGGREGATION.md) tracks supplier deliveries, publication updates, continuous operation and hosted access. See the [release evidence](docs/READINESS.md) before treating a route as live. The [search specification](docs/SPEC.md) and [provider research](docs/PROVIDERS.md) include future work.

The [customer app](docs/CUSTOMER_APP.md) is PWA-first on AWS. Run `pnpm build:pwa` for desktop and mobile web, or `pnpm build:mobile` with Node 24+ to prepare iOS and Android projects using the same web files. See [store distribution](research/distribution/STORES.md). See the [distribution research](research/distribution/README.md), [subscription and channel plan](docs/plan/DISTRIBUTION.md), [AWS preview](ops/aws/README.md) and [AI client setup examples](integrations/README.md). These are offline previews. The local collector must stay private.

Open **Data health** to measure retained inventory, source outcomes, freshness and public editions. See [January 2027 coverage and reproducible checks](docs/RELEASE_MEASUREMENTS.md), [metric definitions](docs/DATA_HEALTH.md) and [source permissions](docs/ACQUISITION.md). A fresh checkout has reference data and starts with no verified live offers.

Run `pnpm --silent acquire` to inspect licensed price coverage offline. To collect the five licensed publication channels continuously on a persistent machine, run `pnpm --silent acquire --watch=catalog,storage,identifiers,histories,weekly`. See [worker settings and timing](docs/PUBLICATION_WORKER.md) and the [seven model price histories](docs/PRICE_HISTORIES.md).

## Packages

| | |
|---|---|
| `packages/core` | Zero-I/O domain model: taxonomy, spec parser, normalization, dedupe, ranking, facet schema |
| `packages/providers` | HTTP runtime (rate limits, retries, circuit breaker, robots.txt) + transports (Shopify/Woo/RSS/JSON-LD/REST) + the provider catalog |
| `packages/engine` | Fan-out orchestrator: runs a search across every applicable provider, streams typed events |
| `apps/server` | Fastify API — `POST /api/search` + SSE stream, facets, provider list, `sources:check` CLI |
| `apps/web` | The search UI |

## Quick start

Use Node.js 22.13 or newer (built-in SQLite) with the pinned pnpm version. Install once, then run the offline checks.

```bash
pnpm install --frozen-lockfile
pnpm verify
pnpm dev            # server on :8787, web on :5173
```

Linux GitHub Actions also tests the built app in headless Chrome against a temporary fixture server. To run the same browser test locally, use `pnpm smoke:web` with Google Chrome installed. Set `PC_SCOUT_CHROME` to a Chrome executable path if it is outside PATH. The test uses its own temporary profile, in-memory database and bundled data. Ordinary local verification does not start a browser.

Open http://localhost:5173. **Market** opens on real [US hardware price history](docs/MARKET.md) from [Pricify (pricify.ai)](https://pricify.ai), adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). No API key is needed. The separate Search tab defaults to generated demo results and never writes demo observations. For live searches set `PC_SCOUT_MODE=live` in the server environment before starting. The [provider guide](docs/PROVIDERS.md) explains how to check configuration offline with `pnpm sources:check` or probe a specific adapter in live mode.

Live observations stay in `~/.pc-scout/inventory.sqlite` across restarts. See [inventory operations](docs/INVENTORY.md) for the HTTP API, backups and privacy. This server is intended for one trusted user on loopback. See [delivery and scale](docs/SCALE.md) for local authentication, resource limits, recovery tests and measured performance through one million synthetic observations.

## Working with collected data

Open **Data health** for [measured inventory, freshness, provider coverage and gaps](docs/DATA_HEALTH.md). Public references and local listings have separate counts.

- Search the [market archive](docs/MARKET.md) by part number and expand a product for dated store lows. Use `pnpm market:refresh --catch-up` to check for missing publications and install up to three at a time. For daily checks, set `PC_SCOUT_MODE=live` and `PC_SCOUT_MARKET_AUTO=1` on the server.
- Explore [US regional price panels](docs/REGIONAL.md) in Market. Equal prices across ZIPs remain distinguishable from separate price changes.
- Open **Market → Newegg catalog** for [daily US component prices](docs/DAILY_CATALOG.md). Search by part number or kit size. Run `pnpm catalog:refresh` to retain the latest licensed snapshot.
- Explore [historic government auction lots](docs/PUBLIC_AUCTIONS.md) in Inventory or [benchmark submissions](docs/BENCHMARKS.md) in Benchmarks.
- Open **Sources** for credential gaps, grant status and measured search results. See [live acquisition](docs/ACQUISITION.md) for working routes and restrictions. The [US](docs/US_LOOKUP.md) and [UK](docs/UK_LOOKUP.md) lookups require individual consent and keep prices out of history.
- Use [saved searches](docs/SCHEDULED.md) to keep filters and opt into local recurring collection. Scheduling is off by default. A [standalone command](docs/SCHEDULED.md#collect-without-the-web-server) can run due searches while the server is stopped. Opt in to [local price, stock and deadline alerts](docs/ALERTS.md) for scheduled observations.
- Open **Inventory** to inspect previous observations and compare an offer's original prices across searches.
- Expand **Source quality** in Inventory to compare attempts that saved observations over time and see where rows dropped out. [Coverage and quality](docs/COVERAGE.md) defines the counters.
- Use the [catalog guide](docs/CATALOG.md) to backfill older inventory, inspect product matches and reverse a mistaken association.
- Open **Specifications** for [EPA hardware model references](docs/ENERGY_STAR.md), field coverage and conflicting product codes.
- Query [GPU specifications and rental rates](docs/GPU_CLOUD.md) in the local API. Hourly rental estimates stay separate from hardware purchase prices.
- Preview and retain [licensed retailer files](docs/RETAIL_FILES.md) with the dedicated importer. Each dated snapshot remains distinct from live searches.
- Receive [signed supplier webhooks](docs/MERCHANT_WEBHOOKS.md) on a dedicated local listener. Only explicitly configured supplier snapshots enter private inventory.
- Review the [verification register](docs/SOURCE_VERIFICATION.md) before counting storefronts as operational.
- Review [listing freshness](docs/LIFECYCLE.md) for what an availability label means. Use [offline maintenance](docs/MAINTENANCE.md) to back up, restore or trim the local history.

## Status

V1 search is in development. A provider registration does not establish live coverage. Check the source, time observed, cost components and listing format before using an offer. Known gaps and the delivery milestones are tracked in the [master build plan](MASTER_BUILD_PLAN.md).
