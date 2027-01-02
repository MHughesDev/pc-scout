# Woot Computers

January 1, 2027 · PC-105. The [developer portal](https://developer.woot.com/) describes keyed feed reads and item detail batches of at most 25 offer IDs. Its published ceiling is one request per second on average, with 1,000 requests per UTC day. Every feed and detail attempt consumes a local slot, even a cached or canceled one. The transport additionally paces one per second per process. Use one active sender per key to respect the aggregate rate across processes.

No `WOOT_API_KEY` or agreement covering comparison, display and historical retention was available here. No live calls, active offers, new observations or persisted inventory resulted. Actual duplicates, rejection rates, coverage, expiry and freshness remain unknown.

Only after confirming those rights and free quota, set the [US API route](SOURCE_VERIFICATION.md) for `woot`. Set `PC_SCOUT_WOOT_BUDGET_DB` to one absolute, previously unused file on a private local disk, shared by every client of this key. With workers stopped, initialize it once from `apps/server`. Replace 20 with the approved daily allowance after accounting for other consumption. Keep this store separate from inventory and backup restoration. Do not reset consumed quota. No key is stored.

```sh
node --import tsx --input-type=module -e "import { initializeWootQuota } from '../../packages/providers/src/transports/woot.ts'; initializeWootQuota(process.env.PC_SCOUT_WOOT_BUDGET_DB, 20)"
```

Unconfigured, missing, exhausted or inaccessible quota files stop the transport before a provider request. The final minute before UTC midnight is held back for in-flight calls. The first subsequent reservation resets the counter for a new UTC day. Clock rollback behind the last reservation blocks access. Operator grants, worker request caps and any shared transport accounting apply separately.
