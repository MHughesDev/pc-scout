# Private collection preflight

Run from apps/server with the installed Node and tsx. This command only checks and prints a launch preview. It creates no folders, stores, jobs or HTTP requests. It cannot establish a publisher grant, machine uptime, encryption, backup quality or sufficient throughput.

Use separate profiles, roots and operating permissions. Set a positive byte reserve from the measured peak WAL plus backup and restore headroom. The 4 GiB examples are illustrative. Use an existing private, persistent Linux filesystem (ext family, XFS, Btrfs or ZFS), owner mode 0700 on directories and 0600 on files. Use a dedicated local account, a trusted path hierarchy and a private profile directory. Confirm physical persistence and local mounting separately. Temporary paths, unknown mounts, symlinks, hard-linked files and uncertain permissions fail closed.

For example, save this as /srv/scout/config/publications.json after reviewing periodic retrieval and retention rights for each listed channel.

```json
{"family":"publication","root":"/srv/scout/market","channels":["storage","weekly"],"grants":["storage","weekly"],"reserveBytes":4294967296}
```

Use the five names in [Publication worker](PUBLICATION_WORKER.md). Keep the two lists equal. An empty private directory is valid before a first acquisition. After a restore, reconcile all daily and weekly reservations separately before enabling access. An empty directory alone cannot prove unused quota.

```sh
node --import tsx src/host/preflight.ts /srv/scout/config/publications.json
```

A saved profile covers **all enabled schedules** in one existing ledger. Review their providers, rights and quotas in [Saved collection](SCHEDULED.md). The schedules grant does not enable a search or replace per-source authorization. Use the established server to initialize or migrate the file before inspection. For enrolled inventory include an absolute witness property outside both roots and set PC_SCOUT_ARCHIVE_WITNESS to the same path. Never move an older witness into place.

```json
{"family":"saved","root":"/srv/scout/data","database":"/srv/scout/data/inventory.sqlite","channels":["schedules"],"grants":["schedules"],"reserveBytes":4294967296}
```

```sh
PC_SCOUT_MODE=live PC_SCOUT_SCHEDULED=1 node --import tsx src/host/preflight.ts /srv/scout/config/saved.json
```

Unset conflicting auto flags and stale path overrides. Exit 0 indicates a successful offline inspection. Exit 2 means hold. Stop writers and let SQLite recover normally before retrying unsettled stores. Never remove WAL or journal files. The immutable read requires exclusive operational access for the inspection. Recheck permissions before launch.

Windows PowerShell diagnostic example using a corresponding local profile with escaped Windows paths in JSON.

```powershell
node --import tsx src/host/preflight.ts C:\Scout\Private\publications.json
```

Windows ACL validation is unavailable. Expect permissions_unknown and exit 2. Do not schedule this profile. Windows was not tested.

Linux x64 kernel 6.18.64, Node 24.24.0, offline fixtures. The suite covers both families, rejected grants and conflicting settings, a closed v10 ledger, wrong schema, link and mode refusals, temporary root, unsupported permission checks, simulated reserve exhaustion and redaction. A test storage callback models a persistent volume. No durable host was certified.
