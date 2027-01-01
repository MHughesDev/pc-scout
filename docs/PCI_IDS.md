# Offline PCI name lookup

The [PCI ID Repository](https://pci-ids.ucw.cz/) maintains names for PCI identifiers. A PCI controller can appear in many products. A matching name does not prove a retail SKU, performance, slot fit, power requirements or compatibility.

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

Offline tests use invented names and IDs. A separate in-memory format check of the [upstream mirror snapshot](https://github.com/pciutils/pciids) dated 2027.01.01 (Git blob `4aa1e067f8a3a872a80279dde87ea0c00e733b61`) indexed 2,529 vendors, 22,193 devices and 18,334 subsystem rows. Of 43,056 keys, 43,006 matched and 50 remained unknown because the referenced subsystem vendor was missing. No third-party rows ship with PC Scout.
