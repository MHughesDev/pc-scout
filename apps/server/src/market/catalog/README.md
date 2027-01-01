# TechFuel HQ daily US catalog

[Lowell K. Wood IV, *PC Parts Deal Finder*, TechFuel HQ](https://techfuelhq.com/data/pc-parts-deal-finder/), dataset `techfuelhq-live-1p-pc-parts-deals` v1.0.0, updated and retrieved January 1, 2027 UTC. Licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). The credit applies to this data and the catalog views derived from it.

[2027-01-01.csv](2027-01-01.csv) is an unchanged copy of the publisher's [affiliate-free CSV](https://techfuelhq.com/data/live-1p-pc-parts-deals-2026.csv). The publisher reuses this URL. The year in its name does not establish the capture date. The January 1 file contains 54,143 bytes and matches the SHA-256 published on the dataset page that day.

```text
fe0e7820d89fee4474ccd8d77da0ad60c4c98857e4908468c4dad6b0145ea938
```

## Interpretation and adaptations

The publisher selected listings marked in stock in a dated US Newegg catalog supplied through Rakuten Advertising. Each capture date refers to the catalog deposit in UTC. Product pages can change. Treat amounts as catalog prices in USD. Seller, condition, stock at checkout, shipping and taxes remain unverified. PC Scout uses this publication independently of searches made through any Newegg adapter.

- The importer verifies the bytes before decoding UTF-8. It accepts at most 1 MiB, 2,000 records, one physical line per record and one UTC date no later than today. It rejects unexpected columns, invalid amounts, malformed fields, duplicate item numbers or brand and part-number pairs, and mismatches between the item number and the exact product URL.
- PC Scout preserves listing titles, which the publisher sometimes shortens, plus the three supplied specification fields. It converts `price_usd` to integer cents and omits comparison prices, unit metrics and editorial badges. Category names are broadened because the SSD bucket includes SATA drives and the RAM bucket includes DDR4 kits.
- Of 210 rows, 209 enter history. They comprise 50 SSDs, 24 hard drives, 45 memory kits, 46 graphics cards and 44 power supplies. The importer excludes item `N82E16822108832` because its recorded Synology part number `HAT3300-4T` conflicts with `HAT3310-4T` in its title. This check handles explicit HAT model conflicts. It does not certify other identities or specifications.

## Offline reproduction

From the repository root, run the following commands with dependencies installed. They check the bundled release without contacting any retailer. Later downloads are subject to the publisher's [terms](https://techfuelhq.com/terms/) and [robots policy](https://techfuelhq.com/robots.txt).

```sh
sha256sum apps/server/src/market/catalog/2027-01-01.csv
pnpm --filter @pc-scout/server exec node --import tsx --test test/catalog-parse.test.ts
```
