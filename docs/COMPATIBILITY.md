# Checking a part against a specific installation

A compatibility result describes **one configuration and the checks shown**. A GPU may fit one slot and block another. A memory profile may exceed the requested speed on one configuration and fail on another. A result does not certify a complete build, predict stability, replace a manufacturer support list or prove a listing genuine.

## Reading results

- **Compatible** means every applicable check passed with attributed evidence.
- **Incompatible** means at least one known constraint failed for the selected configuration, even if other facts remain open. Trying another slot, firmware or operating point requires a new assessment.
- **Unknown** means there is no decisive failure and at least one required fact or check is missing, contradictory, invalid or unsupported. Missing counts remain unknown. Enter zero only for an observed absence.

Each check supplies an ID, label, reason, dotted field paths and the original evidence rows. Keep the individual checks alongside the overall result. A user-entered limit is an assertion about the chosen installation. A structured seller attribute is a claim from that listing. Neither is an independent manufacturer's guarantee.

## Inputs and scope

Use `compatibilityTargets(category)` for host field names, kinds, labels, units and optional allowed values. Supply one supported configuration per assessment. For a board with several mounting positions or operating modes, choose the position or mode being evaluated. A published maximum does not determine free or simultaneously usable capacity.

| Candidate | What the checks cover | Evidence to supply |
| --- | --- | --- |
| CPU | Socket, chipset, specific board and installed BIOS | Exact processor and board identifiers including suffixes, revision and BIOS. Record the checked combination under `support.*`. Mark either support flag false only for an explicit rejection. |
| Motherboard | CPU checks, mounting pattern and main/EPS power | Verify included connectors, case mounting and available plugs. Run RAM, storage and other component checks separately. |
| RAM | Generation, form, rank, ECC, buffering, layout, free slots, per-module and total limits, selected profile, transfer rate and voltage | Enter the validated configuration for this CPU, board, population and profile. Include retained RAM after replacement. A board's ECC capability alone does not establish which modes it accepts. |
| GPU | PCIe x16 slot availability, full advertised link width, contiguous slots, card height and length, PSU minimum and system requirement, power plugs | Use clearances after other hardware and cable bend space. Enter usable free rated plugs of each type. Never infer available plugs from watts. |
| PSU | Mount and depth, system power, mainboard, EPS, SATA and GPU plug counts | Count plugs for one supported cabling plan and include all loads. Do not substitute EPS for PCIe or assume an adapter is present. |
| Storage | M.2 length, key, active slot and protocol, or bay, port, power and protocol for SATA/SAS | Select a matching mount and an enabled protocol after lane sharing. A B+M drive fits either key mechanically. Protocol is a separate check. Other layouts need manual review. |
| Case | Selected board and PSU mounts, PSU depth, GPU space and CPU cooler mount or height | Select an actual simultaneous layout. A radiator may reduce GPU room. |
| CPU cooler | Included socket mount, air cooler height or AIO radiator size | Check thermal capacity, pump power, RAM overlap and radiator thickness separately. |
| Case fan | One fan's mounting size, thickness, free powered header and connector | Check pack quantities, current limits and lighting separately. |

The other 22 categories have **partial exclusion checks**. For example, a cable may be too short, an optical drive may use the wrong interface, a required microphone input may be absent or a mount may have a lower weight limit than the item. A pass still needs manual review. A failed PCIe lane check means the selected slot cannot provide the advertised width. The device may operate at a lower width. No vendor-specific speed fallback, minimum BIOS ordering, cable conversion, power transient model or physical clearance is guessed.

## Calling the core API

For listings, pass host fields to `assessListingCompatibility(listing, targetFields)`. A host field has the same shape as a catalog attestation. Record manual entries with `source: 'user'`, `license: 'user-supplied'`, `verifiedMs` set to the actual entry time and an explicit confidence. Candidate fields must come from structured listing data. The report names the listing by ID and uses its fetch time. The provider-supplied label records the origin without granting redistribution rights. A category inferred solely from text cannot yield a conclusive overall result.

For local [catalog](CATALOG.md) evidence, collect all pages for the chosen product and target, then call `assessCompatibility(category, fields)`. Pass only facts that describe this exact combination. Retain per-row source, license, time, confidence and conflict flags. This pure function neither contacts a vendor nor verifies the caller's evidence. It validates scalar types and requires a positive timestamp and confidence in (0, 1]. Sources for catalog claims must be HTTPS URLs without credentials, queries or fragments. Strings are compared after case and whitespace normalization. Model suffixes, revision punctuation and leading zeros remain significant.

A CPU support record combines `support.cpuModel`, `support.chipset`, `support.chipsetSupported`, `support.boardModel`, `support.revision`, `support.biosVersion` and `support.cpuSupported`. Check the actual BIOS with the vendor before setting the final flag. A row for a different processor, board, revision or BIOS leaves the corresponding check unknown. Omission from a list alone does not prove incompatibility.

## Reference material

The following manufacturer pages informed the rule boundaries. No datasets or product-specific values were imported from them.

- [ASUS CPU support table](https://rog.asus.com/us/motherboards/rog-strix/rog-strix-x670e-a-gaming-wifi-model/helpdesk_qvl_cpu/) shows model-specific BIOS validation.
- [MSI motherboard specifications](https://www.msi.com/Motherboard/MAG-X870E-TOMAHAWK-WIFI/Specification) document CPU-dependent slot modes, shared bandwidth and configuration-dependent memory rates.
- [NVIDIA installation requirements](https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5090/) distinguish card variants, power connection options, system requirements and cable clearance.
- [Kingston storage FAQ](https://www.kingston.com/en/ssd/ssd-faq) distinguishes M.2 keying from the supported storage protocol.

The compatibility regression suite uses generated inputs and reserved example domains. It checks boundary equality, missing fields, conflicting claims, explicit failures, provenance and unsupported configurations without live requests.
