# USB vendor and product names

Open **Specifications → USB identifiers**. Search for `Logitech Receiver` by name or select **Exact USB ID** and enter `046d:c52b`. Expand a result for the USB vendor, numeric pair and line in the published file. The server answers locally. No computer scan, seller lookup, inventory join or external request occurs.

A VID is a vendor identifier. A PID is a product identifier scoped to that vendor. A device name may cover a family or an internal controller. Reused and misleading IDs exist. An exact pair cannot establish a retail SKU, authenticity, supported operating system, performance, stock or price. Review badges highlight explicit warnings in the reported name or parent. Missing badges carry no guarantee.

## Provenance and access

The [USB ID Repository](https://usb-ids.gowdy.us/) supplies its [generated file](https://usb-ids.gowdy.us/usb.ids) with a choice of GPL version 2 or later or the 3-clause BSD license. PC Scout uses the [BSD-3-Clause option](../apps/server/src/components/data/usb/LICENSE.txt) and credits Stephen J. Gowdy and the contributors. Keep the notice and conditions with any redistribution.

At review on January 1, 2027 the [robots policy](https://usb-ids.gowdy.us/robots.txt) allowed the published download. A single bounded HTTPS GET returned HTTP 200 and 732,292 bytes at 19:26:59 UTC. The source version is 2026.12.25. The publisher’s time of day does not declare a time zone. The local collection timestamp is independent of this version.

The file’s locally computed SHA-256 is `8040b50a3e12c10d292d6b82f3b899d68a397a4c01310a256ac68428b551c722`. The source URL changes over time. A later edition will require a new review. Check current publisher access terms and policy before downloading.

## Coverage and collisions

Exactly **24,017** keys resolve in this edition. They comprise **3,430 vendor IDs** and **20,587 vendor/product pairs**. Zero duplicate names under the same key, zero conflicting keys and zero unresolved keys were measured. The application reports lookup outcomes for the pinned keys only. An arbitrary query can still be unknown.

The [PCI edition](PCI_IDS.md) shares 604 vendor numbers and 32 vendor/device numbers with this USB snapshot. The 636 collisions are literal numbers across two independent namespaces. For example, `10de` identifies Authenex in USB and NVIDIA in PCI. The separate maps have no cross-namespace fallback. Switching libraries clears any pending query.

The packer extracts only the vendor and product section before the first `C 00` class header. Class codes, descriptor lists and keyboard usages do not represent device IDs. A non-UTF-8 byte in the later keyboard table lies outside the retained section. Decoding of the entire retained section is strict. The packer removes comments other than the release header, keeps blank lines to preserve original line numbering, trims trailing whitespace and creates four inspectable UTF-8 partitions. The snapshot contains no publisher contact address.

## Reproduction

Use an uncompressed copy of the original file and the repository’s Node and pnpm installation.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/components/pack-usb.ts /absolute/path/usb.ids
```

The command checks the upstream digest, edition, combined output digest, record count and exact stored bytes. Append `--write` to regenerate the four tracked partitions from the reviewed original. A changed input fails before publication. On startup the first lookup loads and checks the bundled edition. Missing or damaged partitions return HTTP 503. Replaying a name does not multiply keys. A conflicting name withholds the key and, for a vendor, its dependent products. The release stays separate from any other edition.

## API

- `GET /api/specifications/usb?id=046d:c52b` accepts four hexadecimal digits or two such fields separated by one colon. Case is immaterial. Response states include matched, unknown, ambiguous and malformed. A missing product never returns just the vendor.
- `GET /api/specifications/usb?q=Logitech+Receiver&kind=device&offset=0` searches the published name and USB vendor. Optional kind is `device` or `vendor`. The response includes up to 20 matches in source order and an exact filtered total.
- Both routes return the USB namespace, source edition and overall key counts independently of filtering. Detailed rows include their line numbers. Use the matching file edition when checking lines.
