# US storage and memory asks

Open **Market → Storage and RAM** for prices by sample day, published seller, category, package capacity and title. Search for `KF548C38BBK2-32` on January 1, 2027. The sample shows a Kingston Fury Beast 32 GB DDR5 kit at $429.99 including listed shipping ($13.44 per GB). Expand the same seller and title for 17 sample days. The first two have a $399.99 asking price. No evidence here establishes a sale, stock or a currently honored price.

PC Scout adapts [1TB.us, Storage price per terabyte index](https://1tb.us/data/), January 1, 2027, retrieved January 1 under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [publisher methodology](https://1tb.us/methodology/). This is a sample of new retail asks in USD. Prices include listed shipping and exclude tax. Shipping cannot be split out, and the sample gives no destination guarantee. Storage rates use decimal TB. RAM rates divide by the capacity of the whole package in GB. The source does not supply a stable seller SKU, exact capture time per price, store URL or manufacturer-verified kit composition in this file. The historical CSV contributes no merchant links. A separate [latest-price export](#seller-item-identifiers) supplies dated identifiers only. No third-party series, tracking links or affiliate data are retained.

## Evidence and transformations

The snapshot archive spans 32 days, December 1, 2026 through January 1, 2027. The 843,923-byte CSV contained 6,543 rows. The bundled gzip in Base64 preserves the downloaded CSV bytes, SHA-256 `3efdb538fc791eb17c63bbf8ed2188e95d4de14799333ff770ae035b8c2f30e4`. The digest is computed locally for reproducibility. The publisher does not provide an independent checksum.

- Removed 9 exact repeated rows. Withheld all 20 distinct prices on 10 indistinguishable seller, title, capacity, category and date combinations.
- Withheld 31 inconsistent records. These include 11 dual-size DDR4 options, 11 ambiguous portable SSDs, 7 microSD selectors, a SATA-only SSD under NVMe, and a 4 TB row whose [Seagate STKR8000400 part number](https://www.seagate.com/support/external-hard-drives/desktop-hard-drives/expansion-desktop-software/) identifies an 8 TB device. Never correct a price by guessing which option the seller intended.
- Retained **6,483** asks across 1,260 exact seller/category/title/capacity groups. The sample contains 17 seller labels overall and 8 in the last 248 accepted rows on January 1. A label may include a marketplace intermediary. Grouping is for viewing, independent of the canonical catalog and of live verification.
- The category totals are 2,256 NVMe SSD, 336 SATA SSD, 625 external SSD, 915 internal HDD, 415 external HDD, 663 microSD, 695 DDR5 and 578 DDR4. This selected panel has no measured denominator for the overall market.

## Seller item identifiers

The [1TB.us latest JSON publication](https://1tb.us/data/1tb-prices.json), *Storage price per terabyte index*, January 1, 2027, is also licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Retrieved January 1 at 19:13:48 UTC. All 250 rows reported the same publisher check time, 03:23:15 Pacific. PC Scout matched each of the 248 accepted CSV prices against the corresponding name, seller, category, capacity, unit, unit rate and price for this publication. The additional source supplies **no new prices or confirmed stock**. A later network check does not advance publication, seller check or original collection time.

A separate JSON file binds seller item tokens to zero-based positions in the accepted day’s CSV sample and its SHA-256 checksum. The app extracts only identifiers on known product paths. It never visits the merchant sites or stores URL queries. The January 1 sample yielded 241 assigned rows and 240 distinct seller-scoped item IDs across eight sellers. These are item references within a store, without a canonical product or cross-date identity claim.

- One Kingston NV3 Amazon ID appears under two titles. Both rows carry a warning and count as one distinct ID.
- Five Best Buy family pages lack a selected SKU. One B&H link points to accessories. An identical truncated TEAMGROUP kit title at the same price represents two Amazon ASINs. All seven cases have no assigned identifier.
- Two observations disagreeing on category, package capacity or amount for the same seller ID lose the ID. Select a day and search for an exact seller item ID or title in **Storage and RAM**. History remains scoped to the original title, seller, category and package size.

### Keep seller identifiers across daily releases

On a persistent server, enable live mode with `PC_SCOUT_MODE=live`. Set `PC_SCOUT_STORAGE_AUTO=1` for the daily CSV and separately set `PC_SCOUT_STORAGE_IDS_AUTO=1` for the seller identifiers. Both default to off. Enabling identifiers alone permits the server to supplement a current archive maintained by a separate CSV command. All processes need the same private `PC_SCOUT_MARKET_DIR`. Remove the relevant flags and restart the server to stop automatic access.

The worker polls local state from 13:00 UTC. It waits until the latest validated storage CSV has today's UTC date. A stale CSV does not reserve a JSON attempt. The publisher's exact Pacific timestamp, license, scope, row count, amounts and accepted rows must agree across the CSV and JSON before any ID file is installed. A publisher revision or midnight rollover during collection leaves the prior release untouched. The JSON export only covers the latest day. A subsequent complete CSV can recover price history for a missed day but cannot fill missing seller IDs.

For a manual check, update the CSV history first and then run the optional latest-export importer once for the matching day.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/market/storage/identifiers-cli.ts
```

The command and server share a once-per-UTC-day identifier reservation under `storage/identifiers`. The CSV and identifier checks have separate daily slots. They respect each other's in-flight lease and HTTP Retry-After across CLI calls and server restarts. A failed, interrupted or cached JSON attempt consumes its slot. Each check permits one policy request and one JSON request with no redirects, a 30-second deadline, 2 MiB JSON cap and 5,000-row limit. The publisher overwrites this export. Missed identifiers remain unknown. Changed licenses, capture times, seller scope, incomplete days or conflicting replacements stop installation. The January 1 live refresh returned unchanged and the immediate retry skipped. Offline tests use a temporary directory for publication, recovery, conflict and competing-writer checks.

### Inspect seller coverage without new requests

Open **Market → Storage and RAM → Update schedule and missing days** or read `GET /api/market/daily/identifiers`. The status reports the latest CSV day, eligible price rows, rows resolved to seller item IDs, distinct seller-scoped IDs and withheld rows. A missing seller edition has unknown yield. A date without IDs never inherits the prior day's IDs. A newly resolved row does not count as another price, a sale or verified inventory. A cached JSON file may supply dated IDs, but cannot renew the last verified download. An unchanged replay leaves the original collection time intact. The live-mode toggle does not affect local status reads.

The automated path was exercised offline with a controlled clock and synthetic downloads. Tests cover CLI contention, delayed CSV arrival, incomplete and conflicting files, cache hits, replay after recovery, interruption, date rollover and publisher cooldowns in both directions. No additional live download was made for these tests.

## Refresh and recovery

The earlier 403 on the policy endpoint had cleared at the January 1 check. At 19:00:51 UTC the command completed a fresh policy check, verified the public dataset metadata and downloaded the historical CSV. Its computed digest matched the bundle exactly. Zero rows were added. A second invocation skipped as expected. Run this command from the repository root after installing dependencies.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/market/storage/cli.ts
```

Run explicitly or via an OS schedule once a day after publication. The [server can schedule daily checks](DAILY_UPDATES.md) with the same reservation and cooldown. No scheduling is enabled by default. Use the server's local account and the same `PC_SCOUT_MARKET_DIR`. The dedicated storage folder defaults to `~/.pc-scout/market/storage`. Back it up separately from private inventory. A local SQLite reservation permits one attempt per UTC day, including failed or interrupted attempts. A challenge or policy refusal stops collection. Recheck the publisher's supported distribution before changing access. No key or merchant access is used.

Each run allows 45 seconds and three fixed requests with no redirects. Limits are 512 KiB for policy and metadata, then 8 MiB and 100,000 rows for the full CSV. Only a complete series with unchanged prior bytes and later days is installed. New rows appended to an older date, a shortened history, date gaps and publisher corrections require review. A temporary file is flushed and atomically renamed under the writer lock. If an installation is damaged, keep the file for diagnosis and restore a known good backup. A failed read shows a warning and serves the last validated in-memory history or the bundle after restart.

## Read API

`GET /api/market/storage?category=ram-ddr5&gb=32&q=2x16GB&seller=Amazon&date=2027-01-01` performs a local read. An omitted date selects the latest day. Results give the exact filtered total and up to 25 rows starting at `offset`. Each matching group includes up to 90 prices through the selected day. For older prices select an earlier date. Missing days stay missing. Publication time and first collection of the stored release are distinct from individual observation dates. Replaying a file does not advance its stored timestamp or create provider activity.
