# Private installation boundary

PC Scout serves one trusted operator per installation. Use distinct OS accounts, private directories, credentials and loopback ports for different people. Keep both the API and Vite on loopback. Do not forward the ports. The optional HTTP token protects the API. Local files, browser profiles and command execution still depend on OS permissions. A user running code as the operator can read the operator's data.

## Data flows to review before sharing diagnostics

| Surface | Data the operator expects to see | What must stay private |
| --- | --- | --- |
| [HTTP and the web proxy](../apps/server/src/access.ts) | Host, socket peer, Origin when present and Fetch Metadata gate each API call. [Vite](../apps/web/vite.config.ts) forwards the original host to a loopback HTTP origin. When configured, Basic or Bearer credentials apply to reads and writes. | Authentication headers, the browser credential cache and all private responses. Anyone with local process access can call an installation without a token. |
| [Search and event replay](../apps/server/src/search-routes.ts) | A search ID, the operator's query, preliminary matches, provider outcomes and the final snapshot. Browser replay also needs the HttpOnly cookie scoped to that stream. Script clients without browser headers share the installation identity. | IDs, cookie, terms, locations and listings. Replay lives in server memory for at most ten minutes. Closing an event reader does not revoke the token or cancel collection. |
| [Saved filters](SCHEDULED.md), [alerts](ALERTS.md) and [inventory](INVENTORY.md) | Explicitly saved filters, notification history, observations and quotes. Saved routes also require the local request header. The ledger excludes demo observations. | Names, saved terms, locations, seller evidence, URLs, prices and active opt-ins. Even a fixture-mode server can read a real inventory. |
| [Source status](../apps/server/src/sources.ts), [health](DATA_HEALTH.md) and [doctor](../apps/server/src/diagnostics.ts) | Counts, source IDs, credential setting names, policy states and reason codes. The untargeted doctor command only inspects configuration. | Environment values, grant payloads, raw transport errors, query strings, response bodies and file paths. Review small samples before sharing even aggregate results. |
| [Saved collection](SCHEDULED.md), [publications](PUBLICATION_WORKER.md) and [trial](MARKET_TRIAL.md) | Local command reports and bounded work under the respective opt-ins. A live search can send search terms to eligible providers. A live server also refreshes FX. | The process environment, arguments, shell history, terminal, private temporary files and any redirected output. Never use credentials as query terms. |
| Logs and recovery | Request logging is disabled. The app can log operational events such as a failed write and its search ID. [Backup](MAINTENANCE.md) and [archive](ARCHIVE.md) copy private records. | Treat startup errors, administrator CLI stderr, logs, SQLite sidecars, snapshots, archive objects and the independent witness as private. Even failure messages from the OS can contain local paths. |

Use a disposable inventory, generated inputs and a clean browser profile for screenshots and tests. Report only reviewed totals, platform, revision and pass or failure categories. Do not attach raw traces, HTTP captures, logs or database files to a pull request. Offline exercises cannot validate live permissions or authorize redistribution.

## Rotate the installation token

1. Stop the API, proxy and clients. Allow the API to close its streams. Close the operator's browser profile and remove cached HTTP credentials.
2. Generate a fresh random secret in a credential manager. Supply it to the server as `PC_SCOUT_ACCESS_TOKEN` (32–256 printable ASCII characters without spaces). Do not put it in arguments, URLs, a Vite variable, shell history or a repository file. The server reads it at startup.
3. Restart locally with collection disabled. Confirm that a request to `/api/inventory` without a token receives 401. Check the retired credential also receives 401 and the replacement receives 200. Use the browser's Basic prompt with username `scout`, or an HTTP client's Bearer header from a private secret store. Old search IDs and cookies cannot recreate a stream after restart.
4. If any check fails, stop the API and review the environment, port and process owner. Keep the old token retired. Rotate provider credentials separately with the issuer if exposed. Re-enable authorized jobs only after checking saved scopes and schedules.

## Keep files private

On POSIX systems start all writers with `umask 077`. Use owner-only directories (0700) and files (0600) for the inventory, sidecars, backups, archives, temporary data, logs and witness. Check the owner, parent permissions, links and ACLs before startup. Applying a mask does not repair existing files. Stop writers and address any unexpected access before continuing. The ledger requests mode 0700 when creating directories. SQLite file permissions also depend on the writer and filesystem. The maintenance command stages backup and restore copies with mode 0600. Use the guarded recovery process for enrolled archives.

On Windows use a private local directory with verified ACLs for the operator and required system principals. POSIX mode tests do not verify Windows ACLs, inherited grants or network shares. This rehearsal covers Linux loopback and local temporary storage. Windows, macOS, shared machines, remote access and provider account rotation need separate evidence.

## Reproduce the checks

From the repository root with dependencies installed, run

```sh
pnpm --filter @pc-scout/server exec node --import tsx --test test/access.test.ts test/private-boundary.test.ts
```

The boundary test discovers registered method and path pairs for inventory, collection diagnostics, benchmarks, saved searches, alerts, search, stream replay and source configuration. At the PC-101 baseline it checked 46 pairs including automatic HEAD handlers and rejected 138 requests across missing credentials, retired credentials and mismatched origins. The count describes the mounted groups. Other groups such as Market and Specifications use the same server hooks and are outside this count.

Generated markers check six authorized diagnostic responses, three command outputs, process logs, interrupted SSE, restart, backup and restored filters. The test verifies that private filters survive restore while summary output omits them. Four framework error responses previously repeated generated input or thrown details. The regression requires generic 400, 404, 414 and 500 responses with no-store headers. Route-specific safe errors remain available. These tests do not audit arbitrary plugins, OS crash reports, third-party browser extensions or every administrative command.
