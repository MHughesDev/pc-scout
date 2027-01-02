# Private US exercise evidence

Run from apps/server with the installed Node toolchain. The default check reads the checkout revision and emits a hold for all three master-plan scenarios. It selects no sources, sends no requests and opens no inventory. A release archive without Git metadata reports a null revision and cannot run the exercise.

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

## Independent evidence and real elapsed time

After the capture process exits, start a new process promptly. Pass --restart-check and the original approval path. The tool opens the private ledger read-only. It records the actual reopen timestamp in an exclusive restart.json and reports whether each final provider ID had a verified-active observation in that exact run. There is no clock override. Preserve identical freshness settings and the approved checkout revision.

The operator separately verifies the permitted source facts and rendered cards, including all grouped members. After the actual freshness interval and auction deadline, inspect the retained display again. Never visit a seller link without the applicable authorization. Do not infer a sale. Record the review in owner-only review.json in the same directory. The reviewer supplies independent evidence. Do not generate this document by copying the ledger.

- Use revision, captureMs (the capture's generatedMs), independent set to true and scenarios keyed by memory, pc and auction.
- Each scenario has groups (ordered arrays of displayed external IDs, including singletons) and rows (one entry per external ID). Each row contains externalId, source, rendered, deliveredMinor, claimedSale, checkedMs and expiredDisplay. Use an actual checkedMs after reopening and no later than review. Require stale for a fixed offer and ended for an auction. claimedSale must be false. Use integer USD cents for a complete delivered quote, otherwise null.
- Source and rendered are independently transcribed objects. Both have url (the public item link with variant), price (amount and currency), format, condition, shipping, shippingCost, country and availability. Use null for an absent optional field and the observed native currency. Shipping is free, known, pickup or unknown.
- Add memory as an array of technology, form factor, modules, GB per module and total GB. For the whole PC add gpu (model ID or model) and drives (ordered media and capacity in GB pairs). For the auction add deadline, bid, premium, premiumRate and lotSize. Keep date-only deadlines distinct.

Finally pass --review and the original approval path. The verifier compares scoped IDs, page and transport counts, persisted outcome, source facts, rendered facts, grouping, explicit costs, restart freshness and elapsed expiry. It rejects future checks and over-budget evidence. Pre-filter history is retained separately. Incomplete delivered costs are counted even if correctly labeled. Zero matches, unverified stock, missing evidence, identity differences or a wrong display hold acceptance. The output is a private exercise decision only. It does not prove rights, actual settlement, recurring coverage over time, commercial viability or deployment.

Exit 0 requires all three independently reviewed live scenarios to pass. Exit 1 means hold. Exit 2 means the input, private environment or execution was refused and needs investigation. Failed execution never grants a retry or a budget reset. Remove the isolated artifacts according to the approved retention policy. There is no installed inventory change to roll back.

## Repository evidence

Offline tests use disposable synthetic data to exercise missing rights, credentials, hidden grants, dispatch ceilings, actual persisted SQLite observations, source differences, grouping, a false sale claim and stale or early expiry checks. They do not authorize or execute any provider request. No private approvals or live exercises are included in this repository.
