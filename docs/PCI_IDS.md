# Offline PCI name lookup

The [PCI ID Repository](https://pci-ids.ucw.cz/) maintains names for PCI identifiers. A PCI controller can appear in many products. A matching name does not prove a retail SKU, performance, slot fit, power requirements or compatibility.

Open **Specifications → PCI identifiers** to search the local edition by name or exact tuple. Try `10de:2684` for an AD102 controller or `10de:0020:1043:0200` for a V3400 TNT subsystem. Expand a name for controller and board vendor details and a link to the original line. All searches are local. An external link opens only when selected.

## Published evidence

This edition comes from the [PCI ID Project’s public mirror](https://github.com/pciutils/pciids/blob/fa594a208e301dbded7044c01996ee592d181cc0/pci.ids). Copyright Martin Mares and Albert Pool. PC Scout uses the [BSD-3-Clause option](../apps/server/src/components/data/pci/LICENSE.txt) and retains the project header. Preserve the notice with any redistribution. The mirror committed version 2027.01.01 at 03:15:05 +01:00. The checkout completed on January 1 at 19:19:42 UTC.

| Kind | Distinct source keys | Resolved names | Unknown |
|---|---:|---:|---:|
| Vendor | 2,529 | 2,529 | 0 |
| Device | 22,193 | 22,193 | 0 |
| Subsystem | 18,334 | 18,284 | 50 |
| Total | 43,056 | 43,006 | 50 |

The 50 unresolved subsystem records lack a listed subsystem vendor. No conflicting or malformed keys were found. Counts reflect the pinned publication only. They do not measure PCI hardware in circulation or distinct commercial products. Some published names themselves describe provisional, wrong, reserved or invalid IDs. Review flags highlight explicit warning words on the row or its parents. Even an unflagged name carries no guarantee of accuracy.

## Reproduce the release

Check out the pinned revision and pass the local `pci.ids` file to the offline verifier. The 1,708,508-byte upstream file has SHA-256 `7a15bd43966c05916476978b597beaf662f2926f526cd5a4e92637ca2000562d`.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/components/pack-pci.ts /path/to/pci.ids
```

The command verifies the upstream digest, removes non-header comments while retaining their line positions, trims trailing whitespace and stops before the device-class section. It reproduces ten UTF-8 files, each at most 175,000 bytes, checks their combined digest and compares each with the shipped copy. Append `--write` to regenerate tracked partitions from the same pinned file. Review changes to upstream terms, version, checksums and row counts before updating the pin. Missing or corrupt partitions yield HTTP 503 without partial matches.

## API

- `GET /api/specifications/pci?id=10de:2684` returns one exact entry or a diagnostic. No ID fallback, name matching or automatic inventory joins occur on this path.
- `GET /api/specifications/pci?q=GeForce%20RTX&kind=device&offset=0` searches published names and resolved parents. The response includes the full filtered count and up to 20 rows in source order. The optional kind is `vendor`, `device`, `subsystem` or `generic_subsystem`. Unresolved names do not enter search.
- Each response reports namespace, provenance, edition-wide lookup outcomes and counts of resolved names by kind. The first read validates and indexes the local edition in memory. No seller, inventory, telemetry or transaction data is used.

In a local Node 24.24.0 run, index construction took 401 ms. Across 50 calls per query the exact `10de:2684` lookup had median 0.005 ms and p95 0.050 ms. The name query `GeForce RTX 4090` had median 3.01 ms and p95 9.30 ms. These are local function timings, excluding HTTP and rendering. Exact queries use the key map. Name searches scan resolved rows to preserve an exact count.

## Parser for other editions

Use a separately obtained, uncompressed [pci.ids snapshot](https://github.com/pciutils/pciids) with its version header. Pass the actual origin, stated license and UTC retrieval time. For a snapshot obtained directly from the upstream URL, use the following call.

```ts
import { PCI_IDS_PROJECT, parsePciIds, lookupPciId } from '@pc-scout/core';

const index = parsePciIds(snapshotText, { ...PCI_IDS_PROJECT, retrievedAt });
const result = lookupPciId(index, pciTuple);
```

The constants describe the upstream distribution under GPL-2.0-or-later OR BSD-3-Clause. Supply separate metadata for other sources. The parser performs no download, provenance authentication, storage or catalog linking. Preserve the original snapshot and its notices separately to reproduce a lookup.

| Identifier | Scope |
| --- | --- |
| `vvvv` | Vendor |
| `vvvv:dddd` | Device within vendor |
| `vvvv:dddd:ssvv:ssdd` | Subsystem vendor and subsystem device under that exact controller |
| `s:ssvv:ssdd` | Independent subsystem in an explicit S section |

Each field requires four hexadecimal digits. Supply the [pci.ids field order](https://man7.org/linux/man-pages/man5/pci.ids.5.html). Windows hardware strings need separate decoding. A match returns its name, normalized tuple, kind, source line and snapshot metadata. Missing IDs and unlisted subsystem vendors return `unknown`. A conflicting name makes the ID and its dependent matches `ambiguous`. Invalid queries return `malformed`. There is no fallback to a less specific name.

The parser skips device classes and extension blocks. It rejects malformed vendor hierarchies, missing or repeated date versions and input exceeding 8,388,608 UTF-16 code units, 150,000 lines or 1,024 characters per line. Bound file reads and decompression before passing text in.

## Validation

Tests reconcile every shipped key and exercise the parser, exact parent checks, corrupt partitions, search pages, unknown IDs, synthetic conflicts and escaping of published labels in the web view.
