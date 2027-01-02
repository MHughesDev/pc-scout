# Historical market prices

Open **Market** to explore US retail asking prices in either server mode. The bundled archive covers 12 weekly releases from October 5 through December 27, 2026. It contains 2,278 product IDs and 68,376 measured daily lows. The newest release in the bundle includes 1,000 products, 972 with a Sunday price. No credentials or provider traffic are needed to view them.

Choose **Last week per part** to include items that fell out of the popular list, with each item's date visible. Search a part number, UPC or product title. For example, `CP2K16G60C36U5W` shows a Sunday low of $439.99 on December 27. The store filter identifies who had the lowest price at the close. It cannot reconstruct every store's catalog. An in-store marker can refer to a distant location. Open the week link to inspect the upstream data.

Each price covers a new product. Models can drop out between weeks. A missing low can mean no reported stock or an unmeasured price. The chart leaves gaps open. A cap excludes unmeasured rows. The change column compares consecutive Sundays for the same product ID, category, maker, part number and UPC or EAN. The baseline comes from the newer release’s corrected prior close. The historical chart keeps each original release. Only negative changes appear under price drops. No result verifies that a seller will honor a past price. Historical data never populates live listings, shopping alerts, sale records or scheduled search outcomes.

## Updates

Run from the repository root. The commands download only public GitHub releases. They send no user queries, visit no retailers and need no credentials. The default update directory is `~/.pc-scout/market`. Set `PC_SCOUT_MARKET_DIR` to the same dedicated local directory for the server and the command. Refresh the Market view after an update. The API detects atomic installations on the next request without a server restart.

```sh
pnpm market:refresh --catch-up
```

Catch-up checks the newest 26 published weeks back to 2026-W41. It installs up to three missing releases per run, newest first, including any newer revision of the latest week. A pin to one upstream commit covers the whole run. Each validated file serves as a checkpoint. A failure stops the command with a nonzero exit and names the affected week. Correct the error and rerun to resume. The JSON summary lists installed weeks, measured daily lows and any remaining work. No changes means a check of the current commit and latest manifest only. Catch-up skips older weeks already present, so use the single-week command for a publisher correction to one of those weeks.

### Daily checks while the server runs

Set both flags in the server environment. For example, in a POSIX shell run

```sh
PC_SCOUT_MODE=live PC_SCOUT_MARKET_AUTO=1 pnpm dev
```

Automatic updates are off by default. They require neither saved searches nor provider credentials. The server checks for due work on startup and then once a minute locally. After a successful check it waits 24 hours before contacting GitHub again, or one hour if more weeks are due. Failed checks retry after 1, 2, 4, 8, 16 and then 24 hours. Previous validated prices remain available. Unset `PC_SCOUT_MARKET_AUTO` and restart to stop this activity.

Servers using the same local Market directory share a schedule in `.market-writer.sqlite`. Each check reserves one hour before the first request. An abrupt exit leaves the reservation in place. After five minutes an unfinished attempt shows as interrupted. A normal shutdown cancels pending network work. Subsequent runs skip completed weeks. Manual checks can run outside the automatic schedule. They share the final write lock and all publisher pauses.

The **Market** tab reads local status and refreshes after expected updates. `GET /api/market` includes `updates.state` and, when available, UTC millisecond timestamps for the attempt, last successful check and next eligible check. Installed and remaining counts refer to weeks. A successful check with no changes does not make a historical price newer.

### Verification and publisher pauses

- A cache signal on **any** response, including the current source revision, a manifest or an individual feed, sets `cached` on an otherwise complete run. A validated cached release can fill history. The automatic worker leaves `updates.succeeded` unchanged and schedules the next normal check. This timestamp indicates a completed check without detected cache signals. It cannot prove direct contact with a merchant. An unpinned latest manifest older than the local archive fails validation.
- The CLI reports `cached` on a completed download. A single-week result uses `changed` for whether the validated local release changed. The catch-up command counts a concurrent installation once across the two writers. `observations` covers the entire week, including earlier values in a correction. A manual run does not update the automatic worker's verification time.
- The worker and both CLI modes check for a shared pause before each request. An HTTP error carrying a positive Retry-After delay or date extends that pause. A zero X-RateLimit-Remaining header or HTTP 429 also honors X-RateLimit-Reset in Unix seconds. When both delays are available the later deadline applies. Exhaustion with no usable delay pauses requests for a minute. The pause covers both GitHub and the pinned raw files. Any already completed weeks remain available if a later request stops.
- `updates.retryAfter` is the active publisher deadline in UTC milliseconds or null. The next automatic check respects both this deadline and the local backoff. An explicit manual command can resume as soon as the publisher pause expires. Use the same private folder for each invocation. An upgrade keeps the old reservation and records pre-upgrade successful checks separately as `legacySucceeded`, since those checks did not distinguish cached responses.

If status is unavailable, check directory permissions and restart the server. A read of Market never starts a download.

### Checking while the server is stopped

For unattended updates without the server, schedule the catch-up command using the local OS scheduler under the server's account. A daily check also recovers missed weekly runs. For example, a crontab entry for 06:15 local time follows. Substitute the actual repository and pnpm paths and ensure Node is on the scheduler's PATH. No jobs are installed by default.

```cron
15 6 * * * cd /absolute/path/to/pc-scout && /absolute/path/to/pnpm market:refresh --catch-up
```

Use `pnpm market:refresh` to fetch the latest week explicitly. Both modes accept an optional full upstream commit after the week or `--catch-up`. For a reproducible single release, run

```sh
pnpm market:refresh 2026-W52 9da85f23a3f9847f5141842992456ae1d9aedae0
```

### Integrity and limits

- Each run uses fixed hosts and filenames, refuses redirects and checks the publication license, dates, site counts and SHA-256 digests against the pinned manifest. Older upstream revisions without digests are unsupported. Currency, product identity, stock and price checks apply before installation and when loading downloaded files.
- A single week has a 60-second network deadline. Catch-up allows 120 seconds and at most 35 requests (one revision, up to four manifests and 30 feeds). The limits are 100,000 bytes for each metadata response, 1,000,000 for each feed and 5,000,000 for a stored week.
- Downloads run outside the writer lock. An independent SQLite lock file in the update directory serializes recency checks and atomic renames. An older release or a different price at the same publication time cannot overwrite newer evidence. Repeating a validated release leaves its file intact.
- The server loads the newest 26 valid downloaded weeks alongside the bundle, checking at most 52 files. Older files remain on disk. The API reports loaded and omitted files in `coverage.retention` and invalid files in `coverage.ignored`. The Market view warns about omissions. Public reference data stays separate from personal inventory backups and live listings.

### Release check

On January 1, 2027, catch-up resolved the [upstream revision](https://github.com/pricify-ai/pc-hardware-prices/tree/9da85f23a3f9847f5141842992456ae1d9aedae0) above. The latest week was 2026-W52 and no week was missing. An explicit refresh into an isolated directory verified all ten feed digests and reproduced the bundled release exactly, including 1,000 product IDs, 6,839 measured daily lows and 161 missing daily prices. These matched existing history and added no new observations. A separate automatic check at 18:24 UTC used two network requests, found no backlog and installed zero weeks. Reopening the temporary schedule and checking again made zero requests. Neither check tested live inventory.

## Read API

- `GET /api/market?q=DDR5%202x16GB&category=ram&order=price` returns up to 25 rows plus coverage and total. Optional fields include `week` (ISO week or `all`), `maxCents`, `store`, `offset`, and `order` (price, name or drop).
- `GET /api/market/2721?week=2026-W52` returns comparable weekly series through the selected release, with daily lows, stock counts and source links.

## Credit

[Pricify (pricify.ai)](https://pricify.ai), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). PC Scout selects and reformats daily fields from the [published releases](https://github.com/pricify-ai/pc-hardware-prices/tree/9da85f23a3f9847f5141842992456ae1d9aedae0), collapses 323 duplicate product-weeks and calculates changes between comparable closes. See [format and attribution](../apps/server/src/market/data/README.md).

## Additional Sunday observations and stock history

The January 1 reconciliation of all 10,027 bundled product-weeks recovered **3,202 prior Sunday lows**. These prices were present in the publisher’s prior-close field, inaccessible as dated history. The first such Sunday is October 4, 2026. The 68,376 original daily lows are unchanged. Opening a product shows the earlier date, amount and the release that reported it. The later release cannot establish a store, stock level or a full week for that isolated observation.

| Previous Sunday status | Product-weeks | Display and ranking |
|---|---:|---|
| Unreported | 360 | No prior value |
| Confirmed | 6,406 | Original and subsequent prices agree |
| Corrected | 4 | Show both original and corrected figures. Use the corrected baseline for the change |
| Withheld | 55 | Category, maker, part or UPC changed on 46 consecutive weeks and 9 reappearances after gaps |
| Prior only | 3,202 | 2,069 first appearances and 1,133 returns after gaps. No price-drop comparison |

These counts describe the selected releases loaded at once. The API checks the latest earlier row with the same source ID even across a gap. It compares category, maker, part number and UPC exactly. A first appearance with no older evidence carries the later release’s identity only. A missing weekly sample cannot manufacture a drop. See `coverage.closes` on the market list and `weeks[].prior` on product histories. A subsequent source correction never rewrites the originally published day in this reconciliation.

The 12 weeks supply 70,189 daily shop counts including 20,790 physical-only counts from week 50 onward. Through week 49 the publisher could include Micro Center shipping as one more shop. A shop count is the number reporting stock at **any** price. It cannot verify a nearby store, the number of shops honoring the lowest price, or current inventory. Keep it separate from the number of retailers. The archive retains unknown prices even on days when it has stock counts.

Model or series was supplied for 8,568 product-weeks. Of all 10,027 product-weeks, 2,750 have a model launch price and 25 have a separate manufacturer list price. A processor list price may apply to volume orders. None are retail offers. The week 52 publication added 30-day ranges of daily lows for 956 of 1,000 rows. A reported 30 days at the closing price means at least that many. These observations follow [Pricify's methodology](https://github.com/pricify-ai/pc-hardware-prices/blob/9da85f23a3f9847f5141842992456ae1d9aedae0/METHODOLOGY.md).

### Reproduction

From the repository root, run `node scripts/pricify-depth.mjs /path/to/pc-hardware-prices` against a local checkout at `9da85f23a3f9847f5141842992456ae1d9aedae0`. This command makes no network requests. It checks publication and license metadata, verifies all 105 JSON feed digests against 12 manifests, recompiles each week, compares every previously retained value, then reconciles just the additional fields against the per-week files. Append `--write` on a working branch to regenerate those files after validation. On January 1 every original weekly row reconciled. Later downloads derive context from their own source documents.

For comparisons by drive capacity, see the [US HDD price index](HDD_INDEX.md).

## Recover an explicit historical range

PC-114 uses the [local full index](../apps/server/src/market/weekly-index/README.md) instead of the rolling window. Pin the reviewed Pricify Git revision. Example from the baseline release, with no downloads needed:

```sh
pnpm market:refresh --plan-deep 9da85f23a3f9847f5141842992456ae1d9aedae0 2026-W40 2026-W52
pnpm market:refresh --deep 9da85f23a3f9847f5141842992456ae1d9aedae0 2026-W41 2026-W52
```

The local plan validates inclusive ISO bounds up to 260 weeks. The January 1, 2027 check returned one unsupported week before W41, 12 present, zero missing or blocked, zero requests and zero added or corrected prices. The 68,376 existing daily lows and 1,813 unpriced days were untouched. The preview cannot tell whether a later week is published. Only run the network form after checking free publisher terms, request allowance and current access.

The network form checks the pinned latest manifest when work exists. It separates out-of-range weeks, attempts up to three due weeks newest first, and stops on the first failure. Each successful atomic file is a checkpoint. Rerun the same command to resume. The original policy covers the 120-second timeout, response limits, publisher cooldown, cache detection and writer serialization. At most 34 requests are needed with an explicit pin. No worker verification time is updated. A refused request can still leave prior progress. Inspect blocked files separately. Never replace them based solely on a gap.

To authorize a specific correction append a quoted argument of the form `YYYY-Www@digest` using the full 64-character selected digest from the index. Each correction needs its own argument. A changed base, older feed or same-time price conflict prevents replacement. For a changed download the old bytes survive in `.prior-YYYY-Www-DIGEST.json` in the private folder. The original bundle remains intact. To restore a previous edition, stop writers, verify the digest, save the active file separately and rename the saved predecessor into place. Recheck the index before resuming. Revert the PR to remove the command.

The result counts new, corrected, unchanged and withdrawn priced product-days within each installed week, keyed by source product ID and day. A change to shop metadata alone adds no prices. Later dates can roll an older file out of Market. Use `readIndexedWeek` with its selected digest to inspect it locally. Synthetic tests cover interruption, concurrent writers, pauses, revisions, replay and a 33-week download directory.
