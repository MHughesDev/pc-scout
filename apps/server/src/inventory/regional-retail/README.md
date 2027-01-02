# Regional merchant files

PC-91 · January 1, 2027. No authorized export or agreement covering collection, comparison, display and retention was supplied for these four merchants. Request budget and merchant requests were both zero for each. No price observations or listings were added. Seller variant counts, changes, actual tax coverage and freshness remain unmeasured for each source. A product path is an input restriction only.

| Merchant | Region | Currency | File review needed |
| --- | --- | --- | --- |
| [Canada Computers](https://www.canadacomputers.com/) | CA | CAD | Require full item prices, selected product codes and explicit sales tax treatment. Financing amounts are ineligible. |
| [Scan UK](https://www.scan.co.uk/terms-and-conditions/business) | GB | GBP | Separate ex-VAT business quotes from VAT-inclusive quotes. Require comparison and retention rights per audience. |
| [Mindfactory](https://www.mindfactory.de/info_center.php/icID/39) | DE | EUR | Reseller offers can exclude VAT. Require a compatible audience and comma decimals. |
| [Scorptec](https://www.scorptec.com.au/brand/AMD) | AU | AUD | Require an eligible local export with explicit GST treatment. A storefront convention cannot fill in missing tax fields. |

Use one authorized supplier and audience per series. Keep each original file private outside Git and follow its retention terms. These tools do not collect, verify or refresh stock.

## Compare approved snapshots

Run `pnpm --filter @pc-scout/server exec tsx src/inventory/regional-retail/cli.ts /private/older.json /private/newer.json` from the repository root. Each file contains a JSON object with `scope` and `rows`. Use the [retailer importer scope](../../../../../docs/RETAIL_FILES.md) as string keys without leading dashes, including `source`, `host`, `region`, `currency`, `supplier`, `kind` (part), `observed-at`, `rights` and any `until`. Profile IDs are `canadacomputers`, `scan-uk`, `mindfactory` and `scorptec`. Only exact registered www hosts and [selected product paths](profiles.ts) qualify.

Supply an array of 1–5,000 rows in up to 8 MiB UTF-8 with precisely these fields. All are strings.

- `sku`, `mpn`, `link`, `title` must identify a selected fixed variant. Omit tracking and account details.
- Set `basis` to `fixed-variant`. Use two decimal places with no grouping or currency symbols in `price`. Use a comma for Germany and a period for the other profiles.
- Use `included`, `excluded` or `unknown` for `tax`. Unknown or differing tax treatment, changed MPN and replaced product links prevent change claims.

`regionalEdition` returns source-native minor units and tax treatment for local use. The CLI only summarizes the two private files. The files remain the history. No database writes or rollback are needed. Additional observations count evidence in the second edition, never net writes. Missing SKUs imply no removal. No FX, shipping or US eligibility is assigned. Replaying one edition returns zero additional observations. Offline tests cover generated changes in all four markets.
