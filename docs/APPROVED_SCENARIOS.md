# Private US exercise evidence

Run from apps/server with the installed Node toolchain. The default check reads the checkout revision and emits a hold for all three master-plan scenarios. It selects no sources, sends no requests and opens no inventory.

```sh
node --import tsx bench/approved-scenarios.mjs
node --import tsx bench/approved-scenarios.mjs --preflight /private/exercise/approval.json
```

Use a new owner-only private directory and regular owner-only files outside the checkout. This tool checks POSIX ownership. It refuses symlinks and shared files. Keep grants, raw evidence, endpoints and operator identifiers private. Only the aggregate JSON is intended for release review.

The approval document has exactly version (1), revision (the full checkout SHA) and routes keyed by memory, pc and auction. Each route requires provider, grant, reference (a private permission record label), hosts (all interactive hostnames), region (US), approvedMs and expiresMs in UTC, maxRequests (1–10 inclusive), and rights. The exact rights are automated_search, retain_history, private_display, comparison, free_quota and either recurring_fixed or live_auction according to the scenario. Approvals must actually cover the adapter endpoints, fixed search terms, local history retention, repeat schedule where applicable and all wire attempts. Credentials belong in the normal secure environment. Never put them in the document.

Use the existing PC_SCOUT_BUDGET_DB described in REQUEST_BUDGET.md. Each interactive route for the selected provider must match the declared grant and hosts. The adapter must be enabled, live-capable, ready, free, support the query and match US scope. A matching declaration cannot establish actual permission or prove a successful response. Missing permission, missing settings, a registered name, an import or an untested public route are insufficient for live acceptance.
