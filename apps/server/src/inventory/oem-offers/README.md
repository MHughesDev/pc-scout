# Review US manufacturer configurations

PC-106 · January 1, 2027. Each manufacturer needs a dated, specifically licensed export with stable order and configuration IDs, selected components, quote validity and permission for private comparison, display and retention. None was supplied. All four have zero direct requests, zero new retained records and unknown actual offer coverage. Never include account, contract, customer or payment information.

| Store | Evidence to resolve before import | US certification IDs | RAM fields | Drive count fields | Rated power fields |
| --- | --- | ---: | ---: | ---: | ---: |
| [Dell](https://www.dell.com/support/kbdoc/en-us/000113633/premier-systems) | Selected options must match the quoted total and approved audience | 153 | 153 | 140 | 139 |
| [HP](https://www.hp.com/us-en/shop/cv/customerservicefaq) | Separate ready-to-ship order codes from configured machines | 192 | 192 | 176 | 151 |
| [Lenovo](https://www.lenovo.com/us/en/) | Keep full machine type, regional suffix and selected configuration together | 489 | 489 | 464 | 463 |
| [Framework](https://frame.work/products/refurbished-laptop-diy-13-gen-intel) | Require evidence for memory, storage and power selections in DIY systems | 6 | 6 | 6 | 6 |

The numeric columns count fields on exact brand labels with United States market membership in [EPA ENERGY STAR Computers V9.0](../../../../../docs/ENERGY_STAR.md), January 1, 2027. A populated field can report zero. These 840 certification IDs represent 801 distinct within-brand model labels. No joins to orders, stock or quoted prices were attempted. Reproduce with `pnpm --filter @pc-scout/server exec tsx src/inventory/oem-offers/cli.ts --references`.

## Private files

Use the exact JSON [OemFile format](quote.ts) with one supplier and audience, a registered US host and one of `dell-us`, `hp-us`, `lenovo-us`, `framework-us`. One edition includes up to 2,000 configurations with up to 128 uniquely named selection slots each. Provide the complete fixed bill of materials. Keep every option code and quantity, including nonstandard options under `other`. An order code includes its regional suffix. Never substitute a family code. Use the same slot identifiers across editions.

Use UTC timestamps including milliseconds. The rights expiry applies at processing time. The quote validity interval includes the start and excludes the end at acquisition. Only the explicitly selected whole configuration total in USD with two decimal places counts. The amount excludes any unquoted costs. Starting prices, expired quotes and changes in configurations cannot produce a price drop.

Run `pnpm --filter @pc-scout/server exec tsx src/inventory/oem-offers/cli.ts /private/earlier.json /private/later.json`. Each file is limited to 8 MiB. Keep the private files outside Git as the durable history. The normalized edition retains component codes and quote windows for local processing. The CLI reports aggregate counts only. Added evidence is relative to the supplied earlier file. Replaying the same edition adds zero. No ledger, migration or network is used. Revert this reader to roll back. Tests use generated quotes only.
