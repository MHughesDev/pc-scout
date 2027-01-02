# Private US exercise evidence

Run from apps/server with the installed Node toolchain. The default check reads the checkout revision and emits a hold for all three master-plan scenarios. It selects no sources, sends no requests and opens no inventory.

```sh
node --import tsx bench/approved-scenarios.mjs
node --import tsx bench/approved-scenarios.mjs --preflight /private/exercise/approval.json
```

Use a new owner-only private directory and regular owner-only files outside the checkout. This tool checks POSIX ownership. It refuses symlinks and shared files. Keep grants, raw evidence, endpoints and operator identifiers private. Only the aggregate JSON is intended for release review.

The approval document has exactly version (1), revision (the full checkout SHA) and routes keyed by memory, pc and auction. Each route requires provider, grant, reference (a private permission record label), hosts (all interactive hostnames), region (US), approvedMs and expiresMs in UTC, maxRequests (1–10 inclusive), and rights. The exact rights are automated_search, retain_history, private_display, comparison, free_quota and either recurring_fixed or live_auction according to the scenario. Approvals must actually cover the adapter endpoints, fixed search terms, local history retention, repeat schedule where applicable and all wire attempts. Credentials belong in the normal secure environment. Never put them in the document.

Use the existing PC_SCOUT_BUDGET_DB described in REQUEST_BUDGET.md. Each interactive route for the selected provider must match the declared grant and hosts. The adapter must be enabled, live-capable, ready, free, support the query and match US scope. A matching declaration cannot establish actual permission or prove a successful response. Missing permission, missing settings, a registered name, an import or an untested public route are insufficient for live acceptance.

## Authorized execution only

The opt-in command is for the private operator after an independent rights review. Never run it with an example plan. In a clean checkout with PC_SCOUT_MODE set to live, the actual shared authority and approved settings, use the same private path with --run-approved instead of --preflight. Leave PC_SCOUT_DB and PC_SCOUT_ARCHIVE_WITNESS unset. The command creates exercise.sqlite and capture.json exclusively in the approval directory. An interrupted or incomplete run may leave these files. Preserve them under the grant and inspect spent quota before any separately approved retry. Never reset the shared budget.

The three serial searches use one approved provider each, at most twenty listings, USD, US scope and a 15 second search budget. DDR5 uses a saved, paused desktop 2×16 GB filter. The whole PC query requires discrete graphics, NVMe and HDD. The auction query requests damaged computers including whole lots. A stricter grant limit still applies. The per-exercise guard precedes PC-138 accounting for each wire attempt. Both limits include policy requests, tokens and retries. No seller link is followed. There is no bid or order action.

The capture contains private run IDs and grouped external IDs. Counts reflect final engine membership, distinct from pre-filter retained history. Capture alone always returns hold pending separate source and rendered checks. Neither the default command nor test suite runs live.
