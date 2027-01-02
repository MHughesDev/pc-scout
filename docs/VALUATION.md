# Delivered cost and historical valuation

In **Saved inventory → Price history**, enter a destination, reporting currency, number of listings and time period. Choose **Compare prices**. The market table switches between per-listing prices and complete orders. Expand **Price evidence** to see native prices, individual charges, exclusions and dated rates. The history table shows the observation number needed to attach additional evidence.

## Reading the result

- The market is the selected offer’s provider region (or its country when the region is absent), explicit condition, active catalog product and exact variant. Revision, memory kit, pack size and other variant fields come from PC-12. Compare one listing as offered, including its full kit. Quantity orders additional identical listings. It never divides a lot into individual components.
- A catalog correction takes effect immediately. Each historical observation must match the active decision’s identity and pass the product variant check. Mixed lots and conflicting identities are excluded. Without a confirmed catalog link, known market or known condition, the view can show individual evidence but withholds a market estimate and winner.
- Asking prices, auction buy-now offers, explicit current bids, procurement awards, estimates and documented sales have independent distributions. Zero-bid openings, expired auctions, disappearing results and stock changes do not prove a bid or sale. The sold price is recorded separately and dated at sale time. The original observation never changes.
- A **complete** delivered cost requires explicit shipping, tax, duty, fees and applicable buyer premium for that observation, price kind, destination and quantity. Enter zero only when confirmed. A range bounds the shipping estimate. An unknown amount leaves the upper bound open. Listing shipping alone is indicative for one listing in its home market. The live results page’s existing item-plus-shipping value remains a subtotal.
- Only the latest observation at or before the requested end time can win. It must be a verified active ask or buy-now price under PC-09, with sufficient stock, no recorded sale as of that time, delivery available, a complete quote and no statistical outlier flag. Auction buy-now offers also require a known, unexpired deadline. Unknown stock supports at most one listing. A stale, superseded, pickup-only or incomplete offer cannot win. Ties use the lower offer ID. Absence of a winner does not mean that no listings exist.

## Add evidence locally

Use the server’s Node 22.13+ and pnpm workspace installation. Stop concurrent maintenance and use the same `PC_SCOUT_DB` as the server (default `~/.pc-scout/inventory.sqlite`). Back up valuable inventory before importing. Run from the repository root with an absolute file path.

```sh
pnpm --filter @pc-scout/server exec tsx src/valuation/import-cli.ts /absolute/path/evidence.json /private/receipts
```

Omit the second path for imports without sales. This illustrative file uses fictitious IDs and a placeholder digest. Replace them with your own observations and checked amounts. Omit any array for which you have no evidence.

```json
{
  "rates": [
    { "from": "CAD", "to": "USD", "source": "daily.official", "rate": "0.75", "asOf": 1769903999900 }
  ],
  "quotes": [
    { "observationId": 3, "kind": "ask", "source": "quote.3", "currency": "CAD",
      "destination": "US-MO", "quantity": 1, "shipping": { "min": 5, "max": 5 },
      "tax": 2, "duty": 0, "fees": 0 }
  ],
  "references": [
    { "observationId": 3, "kind": "procurement", "basis": "awarded_unit", "source": "award.line.4",
      "asOf": 1769904000000, "unitAmount": 110, "quantity": 2, "currency": "CAD" }
  ],
  "sales": [
    { "observationId": 9, "verified": true, "source": "merchant.receipt.271",
      "soldMs": 1769904000001, "amount": 85, "currency": "USD",
      "proof": {
        "kind": "paid_receipt", "settledMs": 1769904000100,
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
        "quantity": 1, "destination": "US-MO", "paidMinor": 9200,
        "shipping": { "min": 5, "max": 5 }, "tax": 2, "fees": 0, "duty": 0, "premium": 0
      }
    }
  ]
}
```

For an observed CAD 130 listing, the example order is CAD 137. At the example rate, the exact total is USD 102.75. Tax, duty, fees, premium and shipping are **order totals** in original major currency units. Enter unknown charges as `null`. Quotes support only `ask`, `bid` and `buy_now`. Supply buyer premium separately from fees. For auctions and offers with published premium terms, a missing premium prevents a delivered total. A published rate or fixed charge is visible as advertised evidence. The app never calculates a premium from that rate. Destination codes have two capital letters with an optional dash and up to twelve uppercase letters or digits. Use a non-personal zone such as `US-MO`. No automatic tax calculation, checkout, address storage or transaction verification is performed.

Use an opaque, non-sensitive source reference of at most 96 characters, beginning with a letter or digit and containing only letters, digits, periods, underscores, colons and hyphens. Only trusted local operators should import evidence. Keep personal details outside both JSON and SQLite. The local API displays the opaque references.

### Evidence requirements

- For a sale, check the matching product, condition, market, payment status, currency, date, order quantity and amounts against a paid receipt (`paid_receipt`) or completed marketplace statement (`marketplace_settlement`). Set `verified` only after reviewing the document. Never submit a winning bid, unpaid invoice, projected value, refunded order or combined order with unrelated items. One settlement per offer and one offer per document are supported.
- Compute SHA-256 on the exact private document bytes. Use its 64 lowercase hex digits in `proof.sha256` and name the local file `<digest>.proof` in the selected private directory. The CLI checks file presence, digest, size (5 MB each and 50 MB per batch) and uniqueness within the database. Keep the original privately for audit. SQLite stores the digest and a narrow set of numeric and coded fields. The report excludes the digest. These checks establish document linkage. The operator remains responsible for authenticating the document and transcribing it faithfully.
- The sale uses the supporting observation’s currency. Multiply the native `amount` per listing by `quantity` (1–1,000), add charges once and reconcile against `paidMinor`, the exact native order payment in minor units. The example gives USD 85 + 5 + 2 = 92, or 9,200 cents. Known shipping requires equal endpoints. Missing charges keep a delivered comparison incomplete even when the total payment is known. Any known subtotal above payment or complete sum differing from payment rejects the file.
- The observation must precede or coincide with the sale. Settlement must follow or coincide with the sale and be no later than import or comparison time. A sale’s unit price and FX use its sale date. Only matching destinations can use actual shipping and charges. Earlier sale claims without proof remain stored and conservatively withhold the offer from winners. Reimport the exact original claim plus proof to qualify it. Legacy sale quotes cannot establish paid charges.
- Separate reference lines support `procurement` with `awarded_unit` or `estimate` with `estimated_unit`. Record only an explicit dated unit amount and quantity for the exact observation’s product, market and condition. Do not divide a whole contract, mixed lot or order containing services. No government awards or transactions ship with this feature.
- Both reference and sale imports reject ambiguous identifiers and mixed offers. Their statistics use only the selected order quantity. Procurement and estimates can contribute unit prices only, dated at `asOf`. Sales and references cannot win a shopping comparison.

Imports accept up to 2 MB and 2,000 entries per array. Each file is atomic. Exact replays add nothing, and a conflict under the same key rejects the file. Rates use pair, publication time and source. Quotes use observation, price kind, destination and quantity. A later observation needs its own quote. The versioned `valuation_*_v1` tables live in the inventory SQLite file and initialize together independently of the collector migration sequence. SQLite backups include them. Removing or compacting an observation cascades to its quotes and sale. FX snapshots are independent of listings.

## Exchange rates in live search

[Rates By Exchange Rate API](https://www.exchangerate-api.com). The [open endpoint](https://www.exchangerate-api.com/docs/free) publishes a daily USD table without a key. The [terms](https://www.exchangerate-api.com/terms) allow caching for end use and prohibit redistribution. Keep the database and backups private. Use conversions as estimates only.

With `PC_SCOUT_MODE=live`, the server checks at startup and every six hours. An atomic SQLite reservation limits this database to one attempt per hour across restarts and worker processes, including failures. Other databases have independent limits. The request uses one fixed HTTPS URL, refuses redirects and accepts only a successful JSON response within five seconds and 64 KiB. A failed request leaves the previous publication time intact.

A usable publication needs the expected provider, success status, USD base, a USD rate of one and a valid publication time no later than the local clock. The app keeps supported positive decimal quotes with at most twelve fractional digits. It commits the original rates, rounded reciprocals and the latest publication's currency list together. A conflicting replay rolls back. Delayed releases can fill earlier history without replacing newer data. Imports and older databases without a verified publication marker cannot enable live conversions. The first successful refresh after upgrading establishes that marker.

Each interactive or scheduled search reads one publication from SQLite at the start, including after a restart. It must be at most 72 hours old. No rates are carried over for currencies omitted by a later publication. The Search view shows the publication date or a native-currency warning. In the event stream, `search.completed.stats.fxAsOf` is the publication time in Unix milliseconds, or `null` without a usable live publication. Example rates apply only in demo searches.

Original prices remain available in inventory. For price limits, price sorting, price summaries and value comparisons, the comparison currency is the requested currency or USD by default. Amounts without a conversion can still appear in their original currency. They cannot pass a numeric price limit, enter the comparison sample or outrank a comparable price in price sorts. Same-currency prices need no external quote.

A single metadata check on January 1, 2027 received HTTP 200 from the [USD endpoint](https://open.er-api.com/v6/latest/USD) with 166 entries including USD. The response reported a publication time of 00:02:31 UTC that day. This checks the response shape and access only. No rates ship in the repository from this check. Recovery, malformed responses, conflicting replays, quota enforcement and rankings were tested offline with synthetic amounts.

## Arithmetic and historical evidence

Times are Unix milliseconds. The existing live USD feed records its dated rates and decimal reciprocals, rounded half up to twelve places. Demo rates never enter history. Import a direct pair for other conversions. An undated, future, unsupported or malformed rate cannot establish a price. Select the newest direct rate published by observation or sale time, breaking timestamp ties by descending source ID. Rates older than 72 hours are shown as stale and cannot be used.

The calculation uses the original normalized decimal amount, pinned currency precision and integer arithmetic. Multiply item amount by quantity, add order charges once, apply the decimal exchange rate, then round once to the nearest target minor unit, half up. Zero item prices, unsupported currencies, excess fractional digits, ambiguous numeric precision, overflow and positive items rounding to zero are excluded. Source precision already lost during ingestion cannot be recovered.

## Market statistics

For each price kind and basis, keep the latest valid sample per provider-scoped offer in the inclusive window. A tie uses the larger observation ID. Earlier polls count as repeats. Separate provider offers remain distinct, even if they may be reposts. This measures observed listings, without extrapolating to marketplace volume.

Percentiles use linear interpolation at `(n − 1) × p`. With at least eight distinct offers and nonzero interquartile range, flag prices outside Q1 − 1.5 IQR through Q3 + 1.5 IQR. Preserve the source and report excluded IDs. Each flagged row identifies its item or delivered basis in the evidence table. Compute statistics on the remaining offers. P10–P90 describes observed dispersion. It is not a statistical confidence interval.

The confidence grade starts at none for zero offers, low for 1–4, moderate for 5–19 and high for 20 or more. Each of wide dispersion (P90 − P10 greater than half the median), no retained recent-half sample, and invalid samples or over 10% outliers lowers it one level, with a floor of low for nonempty cohorts. Missing comparable amounts are counted separately and a majority missing caps confidence at low. This is a descriptive heuristic.

Median change compares two non-overlapping halves, independently deduplicated and filtered. Each requires at least three inliers. A negative change indicates depreciation. Sparse windows report no change estimate. Changes in the seller mix or exchange rate can move the median without a corresponding change in one item’s value.

## Reproducing a comparison

`GET /api/inventory/1/valuation?currency=USD&destination=US-MO&quantity=1&from=1769903999000&through=1769904001000`

The response includes the query, precision, policy overrides, catalog scope, rate age limit, native prices, charge references, dated FX snapshots, run, observation and decision IDs, exclusion reasons, group statistics and the eligible winner. Monetary results use integer target minor units. The read uses one SQLite snapshot. The server computes the full cohort first, then returns up to 100 evidence rows with [short-lived pagination cursors](PC-136.md). If the work budget is exceeded it requests a shorter window and withholds the entire comparison.

Keep the response and a backup when reproducing an audit. Later backfills, retention, catalog corrections or additional dated evidence can change a new calculation. A later ordinary price check cannot replace the earlier as-of price. No external request runs when reading a comparison. Local tests use synthetic observations, controlled clocks, temporary SQLite files and a mocked FX payload. No hardware prices or transactions were verified by the currency tests.
