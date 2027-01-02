# Approved eBay Browse searches

PC-75 · January 1, 2027. No production keyset, approved scope, free quota or history rights were supplied here. The number of live requests and added observations is zero. Real variants, field completeness, exclusions, overlap and reverified listings remain unmeasured. Use the [Buy requirements](https://developer.ebay.com/api-docs/buy/static/buy-requirements.html), [Browse API](https://developer.ebay.com/develop/api/buy/browse_api) and the actual account agreement to determine eligibility. Confirm historical retention, comparisons, display and any deletion obligations separately from simple lookup. Feed approval is independent.

## Configuration change

Keep `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET` outside Git and configure the new `PC_SCOUT_EBAY_BROWSE_APPROVAL` only with an independently approved production keyset. **All regions now require explicit approval**, since the same OAuth credential can serve multiple marketplaces. A US-only declaration allows only US Browse. For a grant covering several markets, list only those two-letter marketplace codes separated by commas. Use the earliest applicable expiry in UTC with seconds and a trailing Z. This intentionally expired example cannot enable any requests.

```text
free-production-comparison-and-history:US:2000-01-01T00:00:00Z
```

A declaration records operator intent. It cannot prove the contract or remaining quota. Restart on grant or key changes. Ineligible or expired scopes report `needs_credentials`, including when all setting names are present. Use `pnpm --silent sources:check --json` offline. Repeated collection requires a valid grant for the full operation, compatible private storage and appropriate [request limits](SCHEDULED.md). Remove the setting to stop further searches. Turning off a route cannot erase retained files. Apply the agreement's deletion requirements through [maintenance](MAINTENANCE.md).

## What gets counted

Each search requests up to five pages of up to 200 summaries each. The only internal continuation is a local multiple of the requested page size for that same [query](https://developer.ebay.com/api-docs/buy/browse/release-notes-archive.html). Never send the returned next URL. Repeated or conflicting positions, stalled pages, cap truncation and failed later reads make results partial. No durable offset is exported because rankings and auctions can move between searches. The local request budget covers OAuth and retries, including one authorization renewal on 401. A failed or throttled page does not trigger automatic transport retries or additional details.

Details default to off. `EBAY_DETAIL_LIMIT` accepts 1–5 unique item variations per marketplace search. Only explicit availability evidence can verify stock. A duplicate cannot create another observation. Conflicting duplicates flag partial evidence. When both buying options are supplied, preserve a current bid and buy-now price on one variation. Opening prices remain separate from bids. No amount establishes a sale.

The debug event `eBay Browse completion` reports pre-normalization variants, fixed asks including buy-now prices, current bids, summary duplicates, detail requests, completed details, omitted details, display restrictions and termination. An omitted detail includes disabled enrichment. Check the persisted inventory and quality measurements separately. Do not add the two amount counts to estimate unique listings.

## Evidence and rollback

The two-cycle intercepted test in `apps/server/test/ebay-us-trial.test.ts` exercised four searches, one OAuth grant, four detail reads and no external traffic. Eight generated summaries yielded four duplicate exclusions, two unique item variations and four dated observations after reopening a disposable ledger. The second pass retained a changed fixed ask and bid while preserving both auction buying options. One variation had explicit stock in both passes. The other remained unknown. The test removed the database. Separate denial and pagination tests cover missing scopes, malformed dates, token reuse after revocation, repeated offsets, the fifth page failing, detail mismatches and withheld availability.

For a permitted real check follow the [temporary trial](MARKET_TRIAL.md) or run scoped fixed and auction queries under a documented schedule. Reconcile each at reopen and again when due before claiming ongoing coverage. Revert the PR to remove these changes only after disabling the credentials and any schedules. No migration is involved.
