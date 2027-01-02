# PC-24 · Import a licensed retailer file

Use this command for a local export you have explicit permission to collect, compare, display and retain as price history. The operator confirms those rights on every invocation. A provider profile, account, key or publicly reachable URL grants no rights. The command never downloads data, changes access settings, uses a live provider or marks a retailer verified.

## Before importing

Use the [PC-16 merchant format](SOURCE_VERIFICATION.md) and check the [retailer profiles](../packages/providers/src/catalog/retail-profiles.ts). Choose one profile with a `merchant` route. Best Buy and Woot are API-only. Use one exact supported product host, region, ISO currency, independent supplier namespace, product kind and acquisition time per file.

- Use a local UTF-8 CSV, TSV or Google Merchant RSS 2.0 file up to 8 MiB. Supply the full snapshot and stable public offer IDs. Split mixed PC and component exports upstream. Item titles must support PC-16's classification.
- Remove customer information, account details, signed URLs and private values before importing. Marketplace profiles need public, stable seller IDs. An identifier must keep the same meaning across acquisitions.
- Use the actual UTC acquisition timestamp (seconds or milliseconds with a trailing `Z`). This determines historical sales, expiration, first and last sightings, and the observation date. Do not substitute download processing time or a file modification date.
- Set `--supplier` to a stable nonpersonal label of 1–36 lowercase letters, digits or underscores. Do not change it to circumvent identity conflicts.
- Use `--until=<UTC-instant>` for a grant with an expiry. Expired grants fail. This check does not erase existing data. Only import if you can meet retention requirements with the available [inventory operations](INVENTORY.md).

## Preview, then apply

Run from the repository root using an absolute local input path. The example illustrates syntax only. Replace all values with your authorized scope and actual acquisition date. The explicit `--rights=collection-comparison-and-history` flag confirms permission. The command reads no remote access configuration for permission.

```sh
pnpm --filter @pc-scout/server import-retail /local/approved.tsv --source=memoryc-us --supplier=store_catalog --host=www.memoryc.com --region=US --currency=USD --kind=part --observed-at=2026-01-10T12:00:00Z --rights=collection-comparison-and-history
```

With no final `--apply`, this checks every row, reports counts and opens no database. The separate PC-16 preview still allows inspecting up to 500 offers. For a whole-system file use `--kind=pc`. Append `--apply` as the last argument to commit to `PC_SCOUT_DB` or the default `~/.pc-scout/inventory.sqlite`. Use the same absolute database path as the server if overriding the default. An in-memory target is refused.

## Results and corrections

The inventory provider is `import-retail-<source>-<supplier>`. The merchant offer ID is preserved, with PC-16's seller scope on marketplaces. Stored observations use the ledger's standard public field allowlist, including acquisition date, product link, identifiers, item price, known shipping, condition and stock signals where available. Optional fields follow PC-16 semantics. Invalid optional identifiers can be omitted and uncertain delivery stays unknown. Inventory totals include these imports. Live quality, scheduled collections, alerts and retailer verification do not.

- `stored` means the entire file was recorded. A later acquisition adds a history point. Late delivery of an older snapshot extends history without replacing a newer price. An absent item is never marked sold or removed.
- `replay` means the same source, supplier, kind and acquisition time already have identical retained observations, regardless of row order. No points were added.
- Empty input, unsupported scope, malformed required fields, duplicate offer IDs, mixed kinds or rejected rows abort the batch. Nothing is partially applied. The command prints only a reason code or summary, never raw offers.
- On apply, `changed_kind` rejects reuse of an existing offer ID across kinds. `conflicting_snapshot` means retained rows at that instant differ from this submission, including after partial retention or a normalization change. Check the original export, authorization, IDs and timestamp before proceeding. Never invent a new time to bypass a conflict.

Offline tests in `apps/server/test/retail-import.test.ts` use generated merchant rows and temporary SQLite files. Run `pnpm test`. These checks show that the importer handles the input contract. They establish no retailer coverage or rights.

## Newegg US parts with explicit variant evidence

PC-78 adds a stricter local path. On January 1, 2027 no licensed seller file was supplied. The [seller endpoints](https://developer.newegg.com/newegg_marketplace_api/newegg_marketplace_api_endpoints_and_time_standard/) confer no general feed rights. The adapter makes zero requests. Use only with permission covering the supplier, seller IDs, variants, private comparisons and retention. Keep the original private file and its license together outside Git. Revoke collection if those terms lapse.

Use an unquoted UTF-8 TSV, up to 5,000 lines of data and 8 MiB. The following header has literal tabs.

```tsv
seller_id	id	sku	mpn	title	link	price	shipping	price_basis	minimum_order_quantity
```

Use a stable nonpersonal seller ID, the selected Newegg N82E item number as `id`, the seller SKU, manufacturer part number and the exact item URL `https://www.newegg.com/p/<id>`. Use the whole selected kit's unconditional fixed price such as `125.00 USD`, an explicit countrywide shipping quote such as `US:::0.00 USD`, `whole_variant` and `1`. Exclude membership conditions, family pages and per-module amounts. Each seller and item pair occurs once. A SKU or MPN change requires review.

```sh
pnpm --filter @pc-scout/server exec tsx src/inventory/newegg/cli.ts /private/parts.tsv --source=newegg --supplier=approved --host=www.newegg.com --region=US --currency=USD --kind=part --observed-at=2027-01-01T12:00:00Z --rights=collection-comparison-and-history
pnpm --filter @pc-scout/server exec tsx src/inventory/newegg/cli.ts --bundles
```

Replace the sample scope, supply any expiry and use preview before appending `--apply` to the first command. PC-24 replay and rollback rules apply. Back up the private ledger first and restore that backup if necessary. The first command compares with the same UTC day in the bounded [daily catalog](DAILY_CATALOG.md). Missing days or missing item IDs yield unknown overlap. No title or adjacent-date joins are allowed.

The second command compares only the January 1, 2027 [TechFuelHQ](DAILY_CATALOG.md) and [1TB.us](STORAGE_HISTORY.md) CC BY 4.0 bundles. The former yielded 209 items from 210 rows with one excluded. Of two identified Newegg rows among 248 accepted storage records, one item-day was shared and one unmatched. There were zero confirmed same-seller quotes. Listed shipping differs by source. No deduplication of prices, live access, stock verification or new observations resulted. Private import yield and freshness remain unknown.
