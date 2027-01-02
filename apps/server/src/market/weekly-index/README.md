# Inventory the local Pricify archive

Run from the repository root with Node 22.13+ and the pinned dependencies installed. This command reads the [bundled releases and context](../data/README.md) plus the dedicated `PC_SCOUT_MARKET_DIR` (default `~/.pc-scout/market`). It never contacts a source, starts a worker, creates directories, or updates verification and scheduling state.

```sh
node apps/server/src/market/weekly-index/cli.mjs
node apps/server/src/market/weekly-index/cli.mjs 10
node apps/server/src/market/weekly-index/cli.mjs 10 "$cursor"
```

The first form streams one JSON object per page, newest first. Supplying a size from 1 to 52 returns a single page. Save its `next` cursor after successfully processing the whole page. Resume with that value until null. Keep results private. Cursors carry scan progress and a local archive fingerprint. Concurrent file changes can invalidate progress. On error discard that scan and restart. A cursor is not a source credential or a remote paging token.

Use `weeklyPages({ folder, limit, cursor })` or `weeklyPage(...)` from `index.mjs`. Each object has `rows`, page-local `counts`, a descending `backfill` list, `totalCandidates` and `next`. Sum counters across a single completed scan. Never sum the repeated total. Only the small bundled baseline, file metadata and one downloaded release at a time are needed for validation.

- Each ISO week has at most one selected release. A newer eligible download supersedes its bundle. An older, invalid or conflicting download retains the bundled fallback where available. A revision string alone cannot prove a changed price. `digest` covers the selected raw download bytes or the serialized bundled week including its verified context. The rejected download's digest is separate where readable. `readIndexedWeek(week, { folder, digest })` revalidates one selected edition, even outside the rolling view.
- `omitted` counts local candidates beyond the normal filename or rolling read limits. `outsideView` counts validated downloaded releases outside those limits. The index requires regular files, strict UTF-8, supported feed membership and publication dates. Local file checks cannot prove upstream authenticity. Use the publisher manifest and approved refresh path for that.
- `backfill` contains internal missing whole weeks between valid endpoints, including a missing week with a corrupt file. Each gap is emitted on the page with its older neighbor. It is a list to investigate, not evidence that the publisher still offers those weeks. There is no inference beyond either endpoint. `missingDays` counts unpriced product-day cells within valid releases. Never backfill these as missing weeks.
- At `741bd3d`, a bundle-only read of 2026-W41 through W52 yielded 12 releases, 10,027 product-weeks, 68,376 daily lows, 1,813 missing daily prices and zero internal missing weeks. These are [attributed historical prices](../../../../../docs/MARKET.md), separate from live inventory. This audit adds zero new prices.

The offline suite `cd apps/server && node --import tsx --test test/weekly-index.test.ts` covers a separate synthetic archive with more than 52 files, cross-year gaps, changed inputs, stale cursors and publication conflicts.
