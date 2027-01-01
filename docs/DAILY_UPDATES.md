# Daily publication checks

PC Scout can check two licensed US price publications independently. Both workers default to off. To enable one, use the same private market directory as the manual commands, set `PC_SCOUT_MODE=live` and the corresponding environment variable below, then restart the local server. Configure all processes sharing the folder consistently.

| Market tab | Server opt-in | Manual command from the repository root | Recovery scope |
| --- | --- | --- | --- |
| [Newegg catalog](DAILY_CATALOG.md) | `PC_SCOUT_CATALOG_AUTO=1` | `pnpm --silent catalog:refresh` | TechFuelHQ replaces its CSV. An earlier missing day may already be unrecoverable. |
| [Storage and RAM](STORAGE_HISTORY.md) | `PC_SCOUT_STORAGE_AUTO=1` | `pnpm --filter @pc-scout/server exec node --import tsx src/market/storage/cli.ts` | A subsequent complete 1TB.us history can recover intervening dates if its prior bytes still match. |

A manual command remains an explicit one-time action. Neither `PC_SCOUT_MARKET_AUTO` for the weekly Pricify series nor `PC_SCOUT_SCHEDULED` for saved searches activates these daily workers. They need no retailer credentials and make no live listing, shopping, alert or inventory assertions.

## Timing and safety

- The automatic worker checks local eligibility on startup and once per minute. It runs from 13:00 UTC each day, or on the next eligible start after downtime. Publishers may release their data at a different hour. No missed-day request burst occurs.
- Manual and automatic runs use the same one-attempt-per-UTC-day reservation for each publication. A manual check before 13:00 consumes that day's attempt. A challenge, failure, interruption or cancellation also consumes it. Overlapping processes share a five-minute lease so an in-flight request spanning midnight cannot install over another worker's result.
- A publisher's positive HTTP Retry-After on a refused request delays further attempts across restarts and UTC dates. The delay does not create an additional same-day retry. Only the existing policy, publication and CSV URLs are allowed. There are no redirects, credential fallbacks or follow-up retailer requests.
- The validators still enforce license, date, size, layout and prior-history checks. A conflict leaves the prior file in place. A cache signal on the metadata or CSV allows a validated historical release to be retained, but leaves the last verified download unchanged. An identical release cannot add a second observation.
- To stop future automatic access, unset the corresponding flag and restart. A graceful shutdown cancels outstanding network work. The SQLite reservation and the publication files under `PC_SCOUT_MARKET_DIR` belong together. Back up the private folder separately from Inventory.

## Inspect coverage

Expand **Update schedule and missing days** on either Market tab. **Refresh local status** only rereads saved evidence. The read-only endpoints are `GET /api/market/daily/catalog` and `GET /api/market/daily/storage`. They never start collection. A null next check means the server worker is off.

The status includes the last attempted time, publisher cooldown, next eligible automatic check, last verified download and its source date, and the most recent installation that added rows. Attempts recorded by older one-day reservations without completion evidence remain unmeasured. A failed or cached check leaves earlier successful verification intact. The status does not establish a current price or stock state.

The history reports validated release dates, internal gaps, and fully elapsed UTC days after the latest date. Trailing days do not prove the publisher has released more data. For storage, publication and first collection times accompany the source day. For the daily catalog, exact publication and initial collection times are unknown. If a catalog file is invalid or outside the bounded read window, gap counts are withheld to avoid calling omitted history missing. No date or price is interpolated.

The worker and recovery tests use private temporary directories, controlled clocks and mocked responses. They cover intersecting attempts, server shutdown, cache headers, conflicting histories, retry delays across midnight, publisher refusal and preservation of the last validated data. No recurring task or new price observation is created by these tests.
