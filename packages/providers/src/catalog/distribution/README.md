# US distribution price breaks

PC-92 · January 1, 2027. None of these services has a supplied grant for hardware price comparison and retained history. This implementation previews a local mapping of one licensed US Mouser Search slice. It never contacts a distributor, assumes a public key, exposes a price in retail ranking or creates a live route.

| Candidate | Useful evidence | Missing authorization |
| --- | --- | --- |
| [Mouser Search](https://my.mouser.com/en/apihome/) | Manufacturer part, order minimum, multiple and up to four price breaks. Selected for the offline mapping. | Approved MyMouser Search key, US USD scope, repeated reads, display, local comparison and history. Confirm assigned limits and no-cost allowance first. |
| [DigiKey Product Information](https://developer.digikey.com/products/product-information-v4/productsearch/pricingoptionsbyquantity) | Priced quantity can differ from the request because of package, minimum, maximum or price optimization. | Product Information application access and applicable OAuth credentials, free request allowance, localized headers and explicit storage and reuse rights. Never substitute a negotiated price. |
| [TrustedParts](https://www.trustedparts.com/en/docs/api) | The Inventory API includes syndicated distributor evidence. | Obtain approved API access and role, country, pricing, attribution, history and display terms. Link only by proven distributor keys. No additional stock may be inferred from syndication. |

No online or operator-file acquisition was possible. Zero live requests, verified orderable package pairs and retained observations before and after this review. Actual quantities, price dates, duplicate rates and availability age remain unknown.

## Local quantity preview

From `apps/server` run `node --import tsx ../../packages/providers/src/transports/distribution/cli.ts 10 30 < approved.json`. Arguments are the exact number of units and maximum stock age in minutes. The preview refuses inputs over 2 MiB or 50 rows. It emits only counts. The source contract below is a mapping for an authorized local snapshot. Do not submit a key, account, personalized price or unreviewed raw response.

Use version 1, source `mouser-us`, region US, currency USD, rights `comparison-and-history`, nonsecret revision, UTC `observedAt` and scope expiry `until`. Populate `parts` with manufacturer, case-sensitive MPN in `mpn`, distributor code in `sku`, packaging, minimum, multiple and up to four ascending breaks. Each break has an exact integer threshold `from` and positive decimal string `usd` with at most six places per unit. Require both minimum and thresholds to satisfy the order multiple. Use `stock` and `stockAt` together for an explicit timestamped quantity. Omit both if unavailable. Supply `leadDays` only when independently documented in days.

The [tests](../../../test/distribution.test.ts) illustrate the exact shape with synthetic values. Run `node --import tsx --test ../../packages/providers/test/distribution.test.ts`. Nine inputs yielded two different packages and six price breaks after one duplicate and six exclusions. Replay yielded identical keys and quantities. The restock test counted one eligible transition after a dated stock update and zero when the timestamp remained old. A historical price can be quoted when current stock is unknown. No offer, freight, minimum order waiver or supplier stock sum follows from a quantity quote.
