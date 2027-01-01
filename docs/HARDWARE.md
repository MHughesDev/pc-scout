# Hardware filters and evidence

In **Parts**, choose a category. Use **Specifications** to find a field by name, unit or dotted key. An empty field has no effect. Set both limits to the same number for an exact match. **Unknown** selects missing or conflicting evidence. **Require structured category and specs** excludes text-only category matches and uses only provider fields for selected specifications. A structured claim still needs independent verification.

The **Specs** section on a result lists observed quantities, units, sources, parser revision and unresolved fields. Confidence describes extraction, not a calibrated probability that the seller is correct. In grouped results, the panel assesses the primary listing. **Check compatibility** above the results accepts one installation in this tab. Enter known values only. Changing the installation recomputes the checks locally without sending a new provider request. See [compatibility rules and scope](COMPATIBILITY.md).

## Search contract

GET /api/facets?mode=part&category=memory returns common fields, existing preset keys and entries in the hardware group. Each hardware entry includes a dotted key, attributeKind, label and optional units, numeric bounds and enumerated options. POST /api/search accepts a part query like the following.

~~~json
{
  "mode": "part",
  "category": "memory",
  "q": "DDR5",
  "attributeFilters": {
    "memory.type": "DDR5",
    "memory.modules": 2,
    "memory.moduleGB": 16,
    "memory.formFactor": "UDIMM",
    "memory.ecc": false,
    "memory.speedMTs": { "min": 4800 },
    "memory.voltageV": { "max": 1.35 },
    "memory.expo": true
  }
}
~~~

All predicates must match. Text is exact after trimming and case folding. Booleans distinguish false from absent. Numbers use the displayed unit and inclusive limits. A null predicate selects unknowns at the requested evidence level. Omit the entire filter object for an unconstrained search. The same validator restricts scheduled and interactive searches to 1–64 recognized predicates in one category. [Saved searches](SCHEDULED.md) also require an explicit source list and their existing size and safety limits. Host configuration is never saved in a search.

`facets.updated` counts observations after filtering, before grouping and truncation. Keys follow the pattern hardware.CATEGORY.PATH. The counts for structured, title, description, unknown and conflict sum to the category's offer count per field. They measure the current result set, not availability across a retailer's catalog.

## Extraction and identity

The registry in packages/core/src/hardware combines the nine main component groups and 22 other categories. It defines 354 category-specific fields, counting shared paths once per category. It keeps units, scalar kinds, source aliases and readers together. Every category also has manufacturer, model, manufacturer part number, revision and items-per-pack fields. The pc-47.1 parser accepts explicit package counts as product.packSize. Stock quantity and the number of DIMMs inside a kit stay separate. Add readers and aliases there, then test extraction, constraints and unresolved values. An unrecognized category stays unclassified. The explicit other category is for miscellaneous accessories.

- Scope inputs to one variant. A category must come from the provider or a recognized classification, never the requested search category. A provider may pass dotted keys in RawListing.structured. Limit keys to 100 characters and values to 256. The extractor considers at most 256 entries, 1,000 title characters and 4,000 description characters. It does not persist arbitrary payloads.
- A valid structured observation takes priority. Conflicting structured aliases or contradictory title and description values without a structured answer invalidate that field. A changed kit total invalidates inconsistent text-derived module counts. Explicit zero and false have meaning. Multiple supported configurations cannot be represented by one scalar. Supply separate variants where possible.
- The new predicates use explicit attributes only. Existing CPU and GPU table estimates remain legacy hints and cannot produce a compatibility verdict. A SKU, PCI controller, socket or matching name alone cannot establish product identity or installation support. [PCI lookup](PCI_IDS.md) works offline with a caller-provided snapshot.
- New snapshots carry specs.attributes, specs.attributeVersion, any attributeConflicts and dotted provenance in the existing observation ledger. Earlier observations stay unchanged. They can lack these fields. Canonical product conflicts also consider rank, profile, voltage, timings, storage protocol and form factor, board model and graphics memory type when present. No schema migration or automatic reassignment is needed.

## Source register

Reviewed 2026-12-31. These references informed field definitions and edge cases. No manufacturer catalog, prices or licensed feeds were copied into the application. Before attaching a [catalog claim](CATALOG.md), check permission, the exact identifier and revision, and record the field, source, applicable license, verification time and confidence. Preserve conflicting claims.

| Reference | Evidence and limits |
| --- | --- |
| [PCI ID Repository](https://pci-ids.ucw.cz/) | The versioned public name database states GPL-2.0-or-later or BSD-3-Clause. Preserve the applicable notices and upstream instructions when obtaining a snapshot. Device names alone cannot identify the board sold. |
| [ENERGY STAR UPS data](https://data.energystar.gov/api/views/ifxy-2uty) | Candidate dataset for certified model numbers and tested real and apparent output. Preserve model scope, certification, configuration, dataset revision and units. Check the linked data license before any import. |
| [AMD Ryzen 9 9950X](https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x.html) | Distinguish boxed and tray IDs, processor socket, supported chipsets, memory subtype, rank and module population. A CPU's ECC capability depends on the board. |
| [MSI MAG X870E Tomahawk WiFi](https://www.msi.com/Motherboard/MAG-X870E-TOMAHAWK-WIFI/Specification) | Slot width, lane allocation and M.2 bandwidth can change with CPU and firmware settings. Count available connectors after occupancy and sharing. Check the support list for the exact board revision and BIOS. |
| [Kingston KF560C30BBEK2-32](https://www.kingston.com/datasheets/KF560C30BBEK2-32.pdf) | One kit can offer JEDEC, EXPO and XMP operating points. Keep a selected transfer rate, voltage and timings together. On-die correction is separate from system ECC. |

## Verification limits

Tests use generated examples, mocked providers, a reopened temporary SQLite ledger, server-rendered web components and a real PCI file format check documented separately. They exercise the schema, extraction, query validation, saved filters, streamed results and compatibility decisions. They establish neither live provider coverage nor physical fit. Some providers return text only. Free text can describe options, accessories, missing items or bundles. Inspect the original evidence before relying on a result.
