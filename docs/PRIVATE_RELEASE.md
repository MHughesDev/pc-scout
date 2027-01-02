# Private release rehearsal

Use a trusted local POSIX checkout of the candidate revision with Git, tar, Node 22.13+, the pinned pnpm, its prewarmed dependency store and metadata cache, and Chrome. Allow room for a clean checkout, dependency copies, the browser profile and temporary SQLite files. Run from the repository root. Ensure that the browser executable is trusted and use an isolated machine with external networking disabled for a host-level offline guarantee.

```sh
node scripts/rehearse-release.mjs --simulate-missing
node scripts/rehearse-release.mjs --check-install
node scripts/rehearse-release.mjs --check-recovery
node scripts/rehearse-release.mjs
```

Only the last command exercises the full release. On success each command writes aggregate JSON and exits 0. An unavailable or failed step exits 2. The missing-artifact exercise intentionally removes the disposable copy of the lockfile and must return 2 at `artifacts`, with `upgradeStarted` false. No command accepts a database path or installs a service. If Chrome is outside PATH, supply the absolute executable in `PC_SCOUT_CHROME`.

## What gets checked

1. Export committed HEAD with Git into a private temporary directory. Exclude untracked files and reject a modified launcher. Record revision, lockfile checksum, actual toolchain and whether it matches the pin. Leave a mismatch unverified. Install with `pnpm install --offline --frozen-lockfile --ignore-scripts` using the existing store and metadata cache. A missing package or required artifact stops the rehearsal.
2. Reject an ungranted host profile. Generate a version 9 inventory from the [migration fixtures](MIGRATIONS.md), including alerts, valuation and benchmarks. Use [verified backup and restore](MAINTENANCE.md) before opening a working copy with the target ledger. Compare API and table counts, permit new hardware references, and verify rollback to a separate old-schema copy with identical counts and owner-only permissions. Recheck the original and backup byte hashes. This is a synthetic, unenrolled single-host exercise.
3. Run `pnpm verify`, require all reported tests to pass and start the built web app on loopback in Chrome. Require the [four shopper scenarios](../apps/web/scripts/release-scenarios/README.md) at 390 and 1280 CSS pixels. Reject incomplete coverage or differing engine, stream, display or reopened IDs. Run the [independent health audit](HEALTH_RECONCILIATION.md) against a separate empty installation and its bundled publications. Unsupported metrics remain visible.
4. Inspect each step's status and milliseconds, the rollback verdict, `pinMatched`, synthetic journey counts, comparison discrepancies and remaining evidence gaps. A passing result applies only to its reported revision and scope. The release decision stays on hold pending live source permissions, field evidence, sustained operations, scale and distribution review.

The launcher strips provider settings, saved worker opt-ins and operator database variables. It supplies a temporary home, isolates the browser profile and disables package downloads. The shopper exercise uses a process-local synthetic transport. A preload rejects non-loopback Node socket connections in processes inheriting the guard and records their count without destination details. Native executables and subprocesses clearing Node options are outside that counter. A zero count alone cannot certify whole-host isolation.

## Recovery

A failed step requires correcting that input and repeating the command. No operator path is upgraded or replaced. If interrupted, inspect only the generated temporary directory and retire its disposable copies after confirming all children have exited. Keep logs private. For an actual upgrade stop writers, preserve the prior compatible application and verified backup, and test a fresh restore before switching. Preserve any later erasures and writes. Enrolled archives require [guarded recovery](ARCHIVE.md) with a current witness. See [private access and token rotation](PRIVATE_BOUNDARY.md).
