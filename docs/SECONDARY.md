# Secondary market coverage

[PC-21 historical government bids](PUBLIC_AUCTIONS.md) adds a searchable, attributed archive of real, closed U.S. computer lots. It is separate from the live provider and licensed file routes below.

PC-17 covers the source contracts and evidence below. All examples and tests use synthetic inputs and intercepted requests. No real listings, credentials, auctions or purchases were used for verification. No source is reported as live-validated here. A catalog row is never proof of an offer.

| Source | Route and coverage | Missing evidence |
| --- | --- | --- |
| [eBay](PROVIDERS.md#ebay-browse) | Browse API with production access. Sixteen markets, two alternate language settings, PC and component searches. Optional bounded detail calls. | Actual regional access, category recall, localized condition text, destination costs and lot sizes without details. |
| [GSA Auctions](GSA.md) | US federal surplus API. Explicit sale and lot identity and high bid. | Service availability, exact close time for date-only fields, unit count without explicit evidence and removal terms. |
| [Reddit](CLASSIFIEDS.md#reddit) | Nine communities. Scoped approved OAuth with separately managed deletion obligations. English sale and price patterns. | Availability, other languages, token refresh and past-post deletion automation. |
| [Craigslist](CLASSIFIEDS.md#craigslist) | 26 disabled city entries including six near southwest Missouri. No requests. | No authorized feed or collection license. |
| Facebook Marketplace, OfferUp, Mercari | Disabled, including file imports. | No authorization for automated discovery or durable retention. See [Meta](https://about.fb.com/news/2021/04/how-we-combat-scraping/), [OfferUp](https://offerup.com/terms) and [Mercari](https://www.mercari.com/us/help_center/topics/listing/policies/prohibited-conduct/). |
| Auction, liquidation and refurbished files | Only the bindings below. Local ingestion into historical inventory. | No marketplace polling, login, scraping, order access, account exports or automatic feed agreements. A verified authentic supplier file is required. |

## Authorized file bindings

These are validation rules for input files. They do not establish that a platform offers a downloadable feed, licenses its listings for reuse or supports any specific region today. Obtain a separate authorized source before using a file. Do not copy restricted listings. [ShopGoodwill's Personal Shopper](https://shopgoodwill.com/Help/FaqDetail/how-do-i-set-up-personal-shopper-searches) is an account feature. Its [terms](https://shopgoodwill.com/about/terms-of-use) and the [GovDeals agreement](https://www.govdeals.com/en/content/site-terms) warrant separate permission checks.

| File source ID | Permitted landing host in parser | Supported file markets |
| --- | --- | --- |
| `shopgoodwill` | shopgoodwill.com | US |
| `govdeals` | govdeals.com | US, CA |
| `publicsurplus` | publicsurplus.com | US, CA |
| `municibid` | municibid.com | US |
| `allsurplus` | allsurplus.com | Explicit market required |
| `hibid` | hibid.com | US, CA |
| `propertyroom` | propertyroom.com | US |
| `bstock` | bstock.com | Explicit market required |
| `liquidation-com` | liquidation.com | US, CA |
| `backmarket` | backmarket.com | US |
| `dell-outlet` | dell.com | US |
| `hp-renew` | hp.com | US |
| `lenovo-outlet` | lenovo.com | US |
| `apple-refurb` | apple.com | US, GB, DE |
| `newegg-refurb` | newegg.com | US |
| `pcliquidations` | pcliquidations.com | US |
| `discount-electronics` | discountelectronics.com | US |
| `server-part-deals` | serverpartdeals.com | US |
| `systemliquidation` | systemliquidation.com | US, CA |
| `servermonkey` | servermonkey.com | US |
| `swappa` | swappa.com | US |
| `jawa` | jawa.gg | US |

Use one exact hostname per file. The listed domain or its www host is accepted. Only refurbishers support the [supplier TSV subset](REFURB_TSV.md). All listed sources support the PC Scout JSON exchange format. It is a mapping target for licensed data, not a claim of compatibility with a vendor's internal payload.

## Import into local inventory

Run from the repository root. Each input is bounded to 5 MiB and 5,000 offers. Provide a single market, product scope and observation instant per batch. Omit `--apply` to validate and count rejects without opening the database. An apply refuses the entire file on any rejected row or empty result. The database uses `PC_SCOUT_DB` or the standard local inventory path. No server or network access is needed.

```sh
pnpm --filter @pc-scout/server import-secondary snapshot.json
pnpm --filter @pc-scout/server import-secondary snapshot.json --apply
pnpm --filter @pc-scout/server import-secondary supplier.json offers.tsv --apply
```

The following is a schema illustration with invented values. Do not load examples into a real inventory. Replace the supplier identifier with a stable public alias of 1–36 lowercase letters, digits or underscores. Use a different alias for each publisher of independently scoped IDs. For TSV, omit the offers array and use a supported refurbisher domain. For parts set kind to `part` and optionally supply a valid PC Scout category such as `memory`.

```json
{
  "version": 1,
  "rights": "authorized-for-local-history",
  "source": "publicsurplus",
  "host": "www.publicsurplus.com",
  "supplier": "training",
  "kind": "pc",
  "region": "US",
  "observedAt": "2025-01-01T10:00:00Z",
  "offers": [{
    "id": "training_01",
    "url": "https://www.publicsurplus.com/training/example",
    "title": "Desktops for repair",
    "format": "auction",
    "priceBasis": "lot",
    "currency": "USD",
    "currentBid": 120,
    "bids": 3,
    "endsAt": "2025-01-02T18:30:00Z",
    "premiumPercent": 10,
    "premium": 12,
    "manifest": [{"qty": 2}, {"qty": 3}],
    "pickup": "only",
    "pickupTerms": "Appointment required",
    "country": "US",
    "subdivision": "MO",
    "city": "Joplin",
    "sellerType": "government",
    "condition": "for_parts",
    "damageNotes": "No power",
    "warrantyTerms": "No warranty",
    "availability": "active"
  }]
}
```

- The declaration records operator intent. It does not confer rights. Use product data only. Keep contacts, street addresses, private seller identifiers, authenticated links and payloads out of inputs. Use public listing IDs and direct links. Use UTC instants with seconds and optional three-digit milliseconds. Future observations fail validation.
- Use `fixed`, `best_offer` or `classified` with `price`. Auctions require exactly one of `currentBid` and `openingBid`. Optional fields include `bids`, `buyItNow`, `reserveMet` and `endsAt`. Opening bids are separate from actual bids. Expiration cannot establish a sale.
- Supply numeric original-currency amounts. Use `shipping` for a known quote, zero for documented free shipping, or omit for unknown. Pickup options are `only` or `optional`. Quote `premiumPercent` in percentage points and `premium` as an absolute charge. They describe the same premium and are never added together. No implicit tax, duty, premium or calculated delivered cost is inferred. Include any applicable premium in the complete fees quote for [valuation](VALUATION.md).
- Use `unit` or `lot` as the price basis. B-Stock and Liquidation.com require `lot`. Use an explicit `lotSize` or map a complete authorized manifest to positive integer quantities. Conflicting counts reject the row. Never use MSRP or a manifest's retail sum as the bid. See [B-Stock](https://bstock.com/blog/buying-basics-all-about-manifests/) and [Liquidation.com](https://www.liquidation.com/c/ReadingAManifest). Stock is the available number of offers. A memory kit's module count is independent.
- Optional `stock` is a nonnegative integer. Availability accepts `active`, `unavailable` or `removed`. Use PC Scout condition codes, seller types, optional `mpn` and digit-only `gtin`. Omit unknowns. Text evidence is bounded and screened. The application retains seller type and rating rather than private contact details.
- Inventory source IDs begin with `import-` and include source, region and supplier. The same source, region, supplier, kind, category and instant identify one immutable batch. Replaying it adds no observations. Split batches sharing that key must be combined before import. An old batch cannot displace a newer observation. Imports lack a measured live request, so the availability assessment never upgrades them to verified active. No provider quality or quota counters are fabricated.
- Live search excludes passed deadlines. A date-only UTC deadline remains approximate through that day and expires at the next UTC day. Hour-window filters require an exact time. Inventory and history keep expired rows. Whole-lot prices are labeled in every price view and excluded from single-unit comparison, grouping, median tags and adjacent change claims. Deactivate **Exclude bulk lots** in search to see them.
