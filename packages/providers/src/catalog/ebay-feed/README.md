# Private eBay Feed file review

PC-108 · January 1, 2027. No approved production [Buy Feed v1](https://developer.ebay.com/api-docs/buy/feed/v1/feed/overview.html) grant, licensed category files or Browse comparison sample were available. A [Buy API agreement](https://developer.ebay.com/api-docs/buy/static/buy-requirements.html) and account approval must cover this separate feed type, US marketplace, specific category, no-cost quota, retention, deletion deadlines and private display and comparison. No redistribution. Confirm category availability and cadence against the current agreement. Do not use a Browse key alone or assume rights from a [legacy feed](https://developer.ebay.com/develop/api-deprecation-status).

No provider was enabled. The staging tool reads private normalized files. It has no credentials, HTTP client, quota usage, merchant verification or ability to update Browse. Direct retained additions and network requests are zero. Live category coverage, update age, rejected and duplicate rows, file sizes, missing intervals, overlap and recovery times remain unknown.

## Rehearse one approved category

Use a private directory outside Git. Normalize only permitted unconditional single-variant fixed USD offers to this exchange format. The code does not interpret raw eBay schema, infer missing changes or decrypt archives. Withhold currency conversions, bids, restricted pricing, signed URLs, tracking and personal fields upstream.

Run `pnpm --filter @pc-scout/server exec tsx ../../packages/providers/src/catalog/ebay-feed/cli.ts /private/edition`. Supply UTF-8 `manifest.json` with these fields.

- `grant` follows [FeedApproval](permission.ts) and must cover the whole sample and local processing time. No default authorization exists. All timestamps use canonical UTC with milliseconds.
- `editions` follows [FeedFile](stage.ts) without `bytes`. The first entry is a nonempty base with `after` set to null. Each delta must declare the exact prior cutoff in `after`, a later `through`, nondecreasing `published` at or after cutoff, identical marketplace and category, data row count and lowercase SHA-256 of the compressed file. Verify completeness and publisher provenance before preparing the manifest. A local digest detects changes and cannot authenticate origin.
- Optional `browse` follows [BrowseSample](compare.ts) with separately authorized US Browse IDs of the form `v1|item|variation` and original check time. An omitted sample yields unknown overlap. A matching item with a different variation cannot count as the same variant.
- Save sequential gzip files `0.tsv.gz`, `1.tsv.gz` and so on in manifest order. Each contains exactly the header below and newline-terminated rows. Use literal tabs, no quotes.

```tsv
operation	item_id	variation_id	price_usd	mpn
```

Use `upsert` for a positive whole-variant amount in dollars with two decimals and optional public part number. Use `withdraw` with both final columns empty for an explicit removal of a staged key. Both IDs are numeric strings. Only a documented absence of a variation permits `0`. Distinct relisted item numbers stay distinct.

The in-memory rehearsal stops on an invalid input, duplicate identity in an edition or missing manifest interval. Limits are 169 editions, 8 MiB compressed and decoded per file, 50,000 rows per file, 64 MiB per aggregate byte counter and 250,000 total rows. Larger files require another approved import workflow. The summary reports the net changes relative to the base, complete counts, edition digests, bytes and replay duration. The `added` count includes the base. A relist counts only reuse of a previously withdrawn exact key. No listings persist from this command. Keep only approved private source files, honor deletion obligations, and restart at the base after interruption.

The generated three-edition test loads six operations on two variants with one withdrawal, one relist, one changed and one unchanged observation. Replay again produces two staged variants with zero net growth. Additional tests cover corruption, truncated gzip, oversized output, clock errors, category scope, optional comparison and process restart. Revert this module and tests to remove the reader.
