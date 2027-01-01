# US daily component prices

Open **Market → Newegg catalog** in either mode. The dated catalog is a selection from [TechFuelHQ, PC Parts Deal Finder](https://techfuelhq.com/data/pc-parts-deal-finder/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The source is a Newegg catalog deposit via Rakuten Advertising. PC Scout checks and groups the published data, displays USD asking prices and links directly to the reported item pages. See the [attribution, transformations and checksum](../apps/server/src/market/catalog/README.md).

**The capture date matters.** Current stock, seller, condition, shipping, tax and delivered total remain unverified. A title may be truncated. A missing day can reflect a missed download or a change in the publisher's selection. It does not establish that an item sold. The catalog cannot trigger a shopping alert, change a verified sale or count as live access to a retailer.

## What to look for

The January 1, 2027 release has 210 rows, 209 accepted. One reported Synology model conflicted with the model in its title. The five broad categories comprise 50 SSDs, 24 hard drives, 46 graphics cards, 44 power supplies and 45 memory kits. The publisher's DDR5 group contains 10 DDR4 kits and its NVMe group includes 10 SATA and three external USB drives. PC Scout searches the supplied titles, identifiers and specifications, avoiding subtype assertions based on group names.

Search for `DDR5 2x16GB` in Memory. The January release shows 20 matching kits. Search for `PVV532G60C36AK` to narrow that to one item. Confirm the manufacturer part number against the store before comparing two listings. Price history requires the same item code, brand, part number, category and three reported specifications. It stops at the selected date. Part numbers shared with Pricify are not additional unique product IDs. The catalog reports one channel's observations separately from the Pricify multi-store lows.

## Refresh once or schedule daily

From the repository root after installing dependencies, run

```sh
pnpm --silent catalog:refresh
```

This command checks a public release. It needs no credentials, live server, search terms or retailer access. It contacts only TechFuelHQ. It checks the robots policy before the dataset page, verifies the exact free CSV distribution and license, then checks file size, SHA-256 and row count. It follows no redirects and never visits a merchant. The overall deadline is 30 seconds. The policy, page and CSV have decoded limits of 512 KiB, 2 MiB and 1 MiB respectively. If a policy, format, checksum or identity check fails, investigate the publisher's current documentation before changing the collector. Do not turn off access checks.

To schedule checks with a running PC Scout server, see [automatic daily publications](DAILY_UPDATES.md). An external scheduler can also run this command once daily after publication. For example, with Node on PATH, replace the repository and pnpm paths in this crontab entry. On Windows use Task Scheduler, set the repository as the working directory and run the same command with the installed pnpm executable.

```cron
15 12 * * * cd /absolute/path/to/pc-scout && /absolute/path/to/pnpm --silent catalog:refresh
```

No OS scheduler is installed. The separate `PC_SCOUT_MARKET_AUTO` flag governs Pricify only. Use the same local account and `PC_SCOUT_MARKET_DIR` as the server. The default catalog folder is `~/.pc-scout/market/catalog`. A SQLite reservation in that folder allows one attempt per UTC day, including failures and interruptions. An immediate retry returns `skipped`. Overlapping processes sharing that folder cannot download twice. A failed attempt returns a nonzero exit. No other source is substituted.

`checked` means the published release validated without explicit cache signals on the metadata or CSV. `cached` means a validated historical file carried cache evidence and cannot advance successful verification. `count` includes excluded rows. `added` counts accepted observations installed for the first time. Re-reading the same day with the same checksum adds nothing. A changed checksum for an existing date stops for review. A captured date earlier than the bundle is refused. The URL is overwritten by its publisher, so missing days may be unrecoverable. Back up this folder separately from Inventory.

Each daily file preserves the original CSV bytes encoded as Base64, the expected row count and checksum. A private temporary file is flushed and atomically renamed under the writer lock. The API detects new files on the next query. It checks at most 62 dated files and loads up to 31 valid downloads plus the bundle. Older files stay on disk. Warnings identify read failures, invalid files and omitted days.

## Evidence and API

At 18:33 UTC on January 1, 2027 a clean command run verified the 54,143-byte file against the publisher's checksum and reproduced the bundle. It reported 210 rows, one excluded and zero added. The next invocation skipped. New days, conflicting releases, retained history, interruption and failed reads are exercised with isolated test files. No second publication was available to verify a price change.

`GET /api/market/catalog?q=DDR5%202x16GB&category=ram` reads the local archive only. The default selection is the latest loaded day. Optional filters are `date` (UTC day), `category` (ssd, hdd, psu, gpu or ram), `q`, `maxCents`, `order` (price or name) and `offset`. Results contain up to 25 items and their comparable price points. Use `total` for the filtered day, `observations` for all loaded days, `excluded` for withheld rows from that release, and `ignored` and `omitted` for file counts. An absent date returns HTTP 404.
