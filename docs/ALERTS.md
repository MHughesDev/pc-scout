# Local price and auction alerts

Open **Saved searches & alerts**. Save a filter, then expand **Alert rules** on its card. Alerts start disabled on every search. Select the signals you want, check **Enable local alerts** and save. Open the **Local alert inbox** in the same dialog. Refresh to see newly due reminders. Mark individual entries as read or browse older notices.

Alerts require a [scheduled search](SCHEDULED.md). The rule never enables collection, changes the interval or contacts another service. The search must be enabled and its worker must be running for new observations. Manual searches, imports and demo results do not produce notices. No mail, webhooks, bids or purchases are sent.

## What qualifies

Only recorded, matching offers from a successful, measured, uncached scheduled read can produce notices. The source observation and collection checkpoint commit atomically with its alert state. A failed write rolls back all three. Missing responses, stale or inconsistent timestamps and failed reads cannot prove an item sold or returned. A fresh observation without a stock signal can report a price with stock unknown.

- **New match** records a first matching listing for the search. A change in listing identity or selling terms starts another series.
- **Stock returned** requires explicit removal or unavailability followed by explicit confirmation of availability. A missing result cannot establish either.
- **Drop** compares two comparable observations in the search currency. Use 0 for any decrease. A target records the first match at or below the threshold or a downward crossing. Identifiers, title, URL, condition, currency, selling format and relevant offer terms must agree before comparing prices. The comparison uses item prices unless the search includes shipping, which requires known shipping. Taxes and unreported fees are excluded. Auctions, known lots, bundles and buyer premiums are excluded from cost signals.
- When several price or stock conditions coincide, the inbox records one reason in priority order of restock, target, drop, then new match. Cooldowns apply per search, offer and reason.
- **Auction lead** schedules one separate local reminder per exact closing time. A date without an exact time does not qualify. A bid change cannot create a price drop. The reminder retains the amount observed when scheduled. Later matching checks can cancel outstanding reminders on withdrawal or a changed deadline. The recorded end can change before the next check. Confirm it at the source.

Blank numeric alert thresholds turn those signals off. Quiet hours use UTC in whole minutes and can span midnight. A notice during that window is held until the end. A reminder delayed past the close is skipped. This is a local history of observed facts. Newer observations, expiration and withdrawal can supersede one. The inbox omits the latest link after an observed removal or elapsed deadline. Other links point to the latest listing for that offer ID. A historic alert can have a different price than the latest listing. [BidProwl](BIDPROWL.md) notices quote the entire lot. The inbox includes no purchase actions.

## Storage and API

Back up the private inventory before upgrading. Schema version 8 adds the rules, watch state and inbox. A changed rule clears future deliveries. Replacing the saved filters or deleting the search removes its alert settings and history. Forgetting an offer removes its watches and alerts. Compaction can remove a previous baseline. No decrease is inferred from a missing price. Older backups can contain saved filters, notices and consent settings.

Use the same local access controls and `x-pc-scout: local` header as scheduled searches. Paths below are under `/api/saved-searches`.

| Endpoint | Purpose |
| --- | --- |
| `GET /:id/alerts` | Read the rule, its revision and the saved search revision. |
| `PUT /:id/alerts` | Send the entire object with both current revisions to update the rule. A stale editor gets HTTP 409. |
| `POST /inbox/replay` | Check up to 100 due pending reminders and return delivered, deferred, suppressed and more. |
| `GET /inbox` | Read up to 30 published notices and retained reasons for withholding on the first page. Use the returned next cursor as the before parameter. |
| `POST /inbox/:eventId/read` | Mark one due item read. Replaying the command is safe. |

The tests use generated listings, mock HTTP, fixed clocks and temporary databases. They cover rollback, restart, duplicate deliveries, quiet hours, withdrawal, compatibility of observed prices and restoration. They do not verify actual retailer availability.

## Pending reminders and recovery

Open the inbox or choose **Refresh latest** after downtime. The app requests a local
eligibility check, then reads the inbox. Check another batch if prompted. This has no
external delivery and uses the existing private access boundary. Each publication and
receipt commit in one SQLite transaction. Repeating a request after losing the response
cannot publish the same event again. A read-only inbox request never releases a queued
event. Older unread delayed reminders without a pinned rule are withheld.

The latest scheduled match must still have trustworthy evidence for that provider's
freshness window. A different identity, catalog decision, search revision, alert rule,
amount for a price notice, withdrawal or revised close can retract a reminder. A revised
closing time earns its own reminder only on a qualifying observation. A changed bid
alone preserves the originally observed amount and deadline. A late check during quiet
hours can defer again. An elapsed auction or a quiet window covering its close prevents
delivery. The inbox distinguishes delayed notices, retractions and suppressed events.
Its aggregate reasons describe retained events only. Deleting a search or offer removes
its history. A policy change or pause can clear future reminders before evaluation.

An explicit structured discontinuation withdraws the individual listing. It says
nothing about the manufacturer continuing production or a sale. Adapters reporting
generic unavailability, zero quantity or sold-out status cannot establish this reason.
Search misses, partial responses and cache hits never create a stock transition.
A return to stock needs a comparable, measured withdrawal and a later explicit active
signal. Unknown shipping remains ineligible for delivered-price comparisons.

Run the following from `apps/server` against synthetic fixtures.

```sh
node --import tsx --test test/alert*.test.ts ../web/test/alerts.test.ts
```

Three auction reminders were due in the downtime case. One refreshed active auction
published once and two expired or stale reminders were suppressed. A retry published
zero. A second case withheld all three after a correction, a cache hit that failed to
renew freshness and an incomplete check. A changed deadline, withdrawn listing and
catalog correction retracted three pending events, leaving only the revised deadline
queued. The forced interruption rolled back both writes. These results describe the
local synthetic trials only.
