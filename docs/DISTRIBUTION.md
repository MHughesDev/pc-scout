# Private distribution review

The current review permits a **local preview only**. It does not authorize public
distribution, hosting or commercial use. No server, network request, publishing
service, grant import or upload is part of this tool. Keep this separate from the
[private application rehearsal](PRIVATE_RELEASE.md).

## Reviewed material

The only candidate is the compact [Pricify US weekly series](../apps/server/src/market/data/README.md),
2026-W41 through W52. The repository credits Pricify (pricify.ai) and records CC BY 4.0
with the [source revision](https://github.com/pricify-ai/pc-hardware-prices/tree/9da85f23a3f9847f5141842992456ae1d9aedae0),
[terms](https://creativecommons.org/licenses/by/4.0/) and adaptations. The credit,
source, selected fields and transformations travel with the weekly data. These are
historical reported prices. They provide no evidence of current stock or market share.

The allowlist covers 12 weekly files, 12 corresponding context files and the original
attribution README. In total the 25 pinned files occupy 3,594,323 bytes. The tool
adds one private verification receipt containing the Git revision, source and license
metadata, approved names, file lengths and SHA-256 digests. It excludes the host
inventory report. The allowance relies on the repository's recorded evidence and
applies only to these exact bytes. Review the evidence independently before any
change of use.

| Material | Local preview rule |
| --- | --- |
| Reviewed weekly files, paired context and required attribution | All 25 must match the allowlist, committed Git blobs and working files |
| Application code, runtime dependencies, builds and third-party datasets | Withhold until separately reviewed for the intended use |
| Credentials, private inventory, SQLite journals, backups and archives | Exclude regardless of retrieval or retention rights |
| [Health downloads](HEALTH_EXPORTS.md), logs, temporary files, maps and exports | Exclude even when generated from aggregate or synthetic inputs |
| Other editions, missing or expired permission, unresolved terms | Deny by default |

Search access, retention, comparison and redistribution are distinct permissions.
[Source research](../research/sources/README.md) documents other routes and reference
families. Registry presence and a configured credential cannot add an artifact.
A new permission requires a separate review of the exact edition, owner, restrictions,
expiry, attribution, private content and intended use. Never update the checksum list
to work around an unexpected change.

## Run without publishing

Use a trusted, stationary POSIX checkout with Git and Node 22.13+ and a local filesystem.
Use a new absolute path outside the checkout, inside a canonical owner-only directory
with no symbolic links. The example writes to a new throwaway directory.

```sh
umask 077
review_root=$(mktemp -d)
node scripts/release-manifest.mjs
node scripts/release-manifest.mjs --preview "$review_root/candidate"
node scripts/release-manifest.mjs --check "$review_root/candidate"
```

All commands return aggregate or reviewed metadata on stdout. A failed check exits 2
without printing private paths. The inventory covers the committed tree and a bounded
walk for additional local entries. Counts distinguish permitted, private, unknown and
excluded entries, broken down by reason. Private directories and other volumes each
count as one excluded or private entry. The walk skips Git internals and dependency
trees and refuses more than 100,000 entries or 24 nested levels. A separate count
records configured storage path variables without scanning their external targets.
The inventory cannot prove that an entire machine is free of secrets.

Preview creates a fresh owner-only directory and files. Check requires the same
revision and verifies the receipt, all bytes, permissions and membership, including
absence of extra files and links. A successful check always retains the distribution
hold. Anyone able to change the trusted launcher and its policy can change this
decision, so verify the checkout before use.

## Recovery and rollback

Preserve the previous verified directory and its matching trusted revision. Build
a candidate at a different path. On a missing credit, mismatched file, interrupted
write or changed permissions, withhold the candidate. Never reuse an interrupted
directory. Inspect and retire only disposable output, restore the prior trusted
checkout in isolation and rerun `--check` on the earlier candidate. No inventory,
alert history or archive witness should be restored as part of this review.

From `apps/server`, run `node --import tsx --test test/release-manifest.test.ts`.
The tests seed a private Git checkout with a restricted edition, expired permission
record, unknown license, synthetic secret, local DB, health exports, archive, logs,
map and temporary files. They verify the exact preview membership, missing credits,
symlinks, changed bytes, unsafe permissions, interruption and recovery. Tests use
only temporary copies.
