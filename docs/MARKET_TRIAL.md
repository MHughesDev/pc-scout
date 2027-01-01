# Temporary market acquisition trial

This local command checks one permitted parts search through the engine, filtering, inventory write and SQLite reopen. It never starts an HTTP server or a saved search. From the repository root, preflight the exact source, category and public keyword without making any requests.

```sh
PC_SCOUT_MODE=live pnpm --filter @pc-scout/server exec node --import tsx src/market-trial-cli.ts --provider=littlebird-au --category=storage --query=NVMe
```

Append `--run` for a single approved trial. The Little Bird route is a private, one-time Australian lookup. It does not authorize automated accumulation. US routes also require `--approved-free-access`. Supply that flag only after confirming free quota, permission for this search and temporary local storage. It does not grant rights, create accounts, check remaining quota or replace credentials.

| Provider | Scope required | Maximum HTTP attempts |
|---|---|---:|
| littlebird-au | Public AU lookup subject to publisher policy | 12 |
| ebay-us | Approved production Browse access, EBAY_CLIENT_ID and EBAY_CLIENT_SECRET | 6 |
| bestbuy | Approved unexpired API scope in PC_SCOUT_RETAIL_ROUTES and BESTBUY_API_KEY | 6 |
| gsa-auctions | Approved personal GSA_AUCTIONS_API_KEY | 1 |

Use an exact part category from the application and a public title phrase of up to 64 characters. Arguments can appear in shell history. Never put secrets in a query. The 20-second search budget covers one provider, with up to 50 normalized rows. Policy, token, retry, page and detail requests share the cap. A Retry-After delay stops additional attempts during this trial. Observe the reported delay and provider limits before any separate invocation.

The command reports aggregate quality counts, lifecycle states, matching rows recovered after reopening and matching verified active rows. A title must contain the query phrase, ignoring case. Storage includes unmatched and sold-out rows. A cache hit suppresses observation writes. A partial read cannot verify availability. Bids and fixed asking prices are counted separately. A successful match does not guarantee stock or establish a sale.

The temporary directory is private. The command closes and removes it on completion, cancellation or a handled failure. A forced process termination can leave a temporary directory named `pc-scout-market-trial-*` in the system temporary folder. Use a private temporary volume. The command ignores PC_SCOUT_DB and refuses environments with PC_SCOUT_ARCHIVE_WITNESS configured. Trial inventory never contributes to persistent coverage. Exit code 0 indicates successful preflight or a complete network match recovered after reopen. Exit code 1 indicates no such match or a failed trial. Exit code 2 indicates invalid arguments or an access refusal.
