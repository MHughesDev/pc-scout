# Historical market prices

Open **Market** to explore US retail asking prices in either server mode. The bundled archive covers 12 weekly releases from October 5 through December 27, 2026. It contains 2,278 product IDs and 68,376 measured daily lows. The newest release in the bundle includes 1,000 products, 972 with a Sunday price. No credentials or provider traffic are needed to view them.

Choose **Last week per part** to include items that fell out of the popular list, with each item's date visible. Search a part number, UPC or product title. For example, `CP2K16G60C36U5W` shows a Sunday low of $439.99 on December 27. The store filter identifies who had the lowest price at the close. It cannot reconstruct every store's catalog. An in-store marker can refer to a distant location. Open the week link to inspect the upstream data.

Each price covers a new product. Models can drop out between weeks. A missing low can mean no reported stock or an unmeasured price. The chart leaves gaps open. A cap excludes unmeasured rows. The change column compares consecutive Sundays for the same product ID, category, maker, part number and UPC or EAN. The baseline comes from the newer release’s corrected prior close. The historical chart keeps each original release. Only negative changes appear under price drops. No result verifies that a seller will honor a past price. Historical data never populates live listings, shopping alerts, sale records or scheduled search outcomes.

## Updates

The server reads the bundle and validated updates on the first market request. To load a new release, run `pnpm market:refresh` from the project root, then restart the server. This explicit public-data download calls GitHub once to pin the publication and requests a fixed set of JSON files from that commit. No retail sites or user search terms are involved. The default local update directory is `~/.pc-scout/market`. Set `PC_SCOUT_MARKET_DIR` to use a dedicated directory shared by the server and the command.

To reproduce an older release, supply its ISO week and optionally the full upstream commit, for example

```sh
pnpm market:refresh 2026-W52 9da85f23a3f9847f5141842992456ae1d9aedae0
```

Run once per missing week. Refresh enforces a time budget, host, byte limit, attribution, currency, date and consistency checks. Updates use one temporary file and an atomic rename. The latest 26 downloaded week files supplement or supersede bundled weeks. A download with an older publication time cannot replace a newer release of that week. The loader skips outdated or corrupt updates with a warning. A failed download preserves the last valid file. The price archive is public reference material. It is separate from personal inventory backups.

## Read API

- `GET /api/market?q=DDR5%202x16GB&category=ram&order=price` returns up to 25 rows plus coverage and total. Optional fields include `week` (ISO week or `all`), `maxCents`, `store`, `offset`, and `order` (price, name or drop).
- `GET /api/market/2721?week=2026-W52` returns comparable weekly series through the selected release, with daily lows, stock counts and source links.

## Credit

[Pricify (pricify.ai)](https://pricify.ai), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). PC Scout selects and reformats daily fields from the [published releases](https://github.com/pricify-ai/pc-hardware-prices/tree/9da85f23a3f9847f5141842992456ae1d9aedae0), collapses 323 duplicate product-weeks and calculates changes between comparable closes. See [format and attribution](../apps/server/src/market/data/README.md).
