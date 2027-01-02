# Signed merchant snapshots

PC-172 lets a supplier or trusted relay deliver a complete product feed into a private inventory. This is a custom contract. The 57 [merchant profiles](SOURCE_VERIFICATION.md) with file support specify which product links and currencies PC Scout understands. No merchant has agreed to send this format by default. Native store webhooks and remote ingress require separate configuration and review.

## Configure one or more suppliers

Use a trusted private machine and the same protected inventory as the [retail importer](RETAIL_FILES.md). Keep credentials in a secret manager and inject them into this process alone. Choose a separate dedicated 32-byte random secret per route, represented by 64 lowercase hex characters. Distribute it privately to that one sender. Never place the key in an argument, configuration document, URL or Git file.

Set `PC_SCOUT_DB` to an absolute file path. Supply `PC_SCOUT_MERCHANT_HOOKS` as a JSON array of 1–256 operator-approved bindings. The following expired example illustrates the schema. Set `PC_SCOUT_HOOK_KEY_WAREHOUSE` separately. Confirm the source, supplier label, exact product host, product kind, region, currency, validity window and permission for collection, comparisons and retention before enabling a binding.

```json
[{
  "source": "memoryc-us",
  "supplier": "warehouse",
  "host": "www.memoryc.com",
  "kind": "part",
  "region": "US",
  "currency": "USD",
  "rights": "collection-comparison-and-history",
  "since": "2026-10-01T00:00:00.000Z",
  "until": "2026-11-01T00:00:00.000Z",
  "key": "PC_SCOUT_HOOK_KEY_WAREHOUSE"
}]
```

Run `pnpm merchant:hooks --check` to validate configuration without opening the inventory or a socket. Run `pnpm merchant:hooks --listen` to start the separate receiver at 127.0.0.1 on port 8790. Override only the port with `PC_SCOUT_HOOK_PORT` (1024–65535). The regular application does not open this endpoint. A remote supplier needs a separately approved authenticated delivery relay on the host. The relay should forward the exact signed bytes to the local URL using a local Host header. Never expose the inventory API, forward its port or put supplier keys in a browser.

## Sender contract

- POST to `/v1/merchant/{source}/{supplier}/{kind}` with no query string. Use exactly `Content-Type: application/octet-stream` and an uncompressed UTF-8 CSV, TSV or Google Merchant RSS 2.0 body up to 1 MiB. Send one complete snapshot with stable, nonpersonal IDs and no order or account fields. For larger files use the reviewed [local importer](RETAIL_FILES.md). Never split a snapshot under the same key.
- Supply `X-PC-Observed-At` for the original acquisition and `X-PC-Sent-At` for the current delivery. Both require UTC with milliseconds. Observation must be within the granted interval, no later than delivery and no later than receipt. The sent time must be within five minutes of receipt. The end of a grant is exclusive. The receiver checks again after acquiring the writer lock.
- Set `X-PC-Signature` to `v1=` followed by lowercase HMAC-SHA256 hex. Use the decoded 32-byte key. Sign the UTF-8 prefix below and append the original bytes without modifying line endings or adding a final delimiter. This example expects path, sent, observed and body from the supplier.

```js
import { createHmac } from 'node:crypto';
const prefix = ['pc-scout-v1', 'POST', path, sent, observed, ''].join('\n');
const signature = 'v1=' + createHmac('sha256', Buffer.from(secretHex, 'hex'))
  .update(prefix).update(body).digest('hex');
```

## Results and recovery

A successful 201 response reports stored counts. Check Inventory under `import-retail-<source>-<supplier>`. Webhooks and local files share the same durable key of source, supplier, kind and acquisition instant. A retry with the same normalized snapshot returns 200 and zero additions. After a lost reply, resend the original observation with a fresh delivery timestamp and signature. A different snapshot at the same instant, a conflicting previously retained identifier, or a replay after partial erasure returns 409. Inspect the original data and grant before resolving. Never invent a timestamp to force ingestion.

401 means invalid or expired authorization. A remote peer or invalid host returns 403. Large or unsupported bodies return 413 or 415. Invalid snapshot data returns 422. Fix rejected inputs before retrying. Observe Retry-After on 429 or 503. Repeated failures require operator review. The receiver keeps no durable task queue. A sender must retain eligible unacknowledged events within its authorized window.

An older snapshot extends history without replacing a newer price. Missing rows cannot establish delisting or sale. The importer adds no verified live stock, provider success or automated purchase. To suspend or rotate, stop the listener, drain requests, revoke the old key and restart with reviewed settings. On permission withdrawal remove the binding, stop deliveries and handle retained data under the applicable deletion procedure. Restore only a reconciled backup. No new database schema is required.

## Evidence

Run `node --import tsx --test test/merchant-hooks.test.ts test/retail-import.test.ts` from apps/server. The generated loopback exercise stores two offers, rejects the old signing key and refuses a conflicting variant without inserting the other item. Separate cases check the 57 eligible profiles at configuration time, request limits, delayed snapshots, restart, duplicate submission, expiration and writer contention. These tests use disposable storage and no external supplier.
