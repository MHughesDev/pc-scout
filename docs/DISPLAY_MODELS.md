# Display model evidence

Open **Specifications → ENERGY STAR → Display models · EDID**. This independent reference library uses Linux Hardware reports. It has no EPA certification or commercial product matching role. Search by model code, reported manufacturer or resolution. Select an input to find codes with a matching variant. Expand a code to review **all** its measurements, including conflicting evidence outside the filter.

For example, search for `DELA0E9`. The publication includes four digital reports of 3840×2160 and one of 1920×1080, all with 27.7-inch diagonals. The application retains both groups. A majority is insufficient to select a single resolution. Resolution is the reported measurement. It establishes neither the native maximum nor the supported refresh rates.

## Source and rights

Adapted from the [Linux Hardware EDID repository](https://github.com/linuxhw/EDID), [digital](https://github.com/linuxhw/EDID/blob/9c0c1bffc9c0f1cb2044115149a5ecb1652803f8/DigitalDisplay.md) and [analog](https://github.com/linuxhw/EDID/blob/9c0c1bffc9c0f1cb2044115149a5ecb1652803f8/AnalogDisplay.md) tables. The [upstream license](https://github.com/linuxhw/EDID/blob/9c0c1bffc9c0f1cb2044115149a5ecb1652803f8/LICENSE) is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The publisher committed this edition on January 8, 2026. Both tables were retrieved on January 1, 2027. Reported year made is separate from publication and collection.

Only the two summary tables and the license were read. No individual probe file, hostname or contact was collected. The converter uses each summary row’s opaque report identifier only to check uniqueness during conversion. An unexpected duplicate stops the build. The output discards report IDs, links and display names. Manufacturer labels remain exactly as reported, including shortened labels on 1,738 accepted rows. A pipe in one name is harmless because the converter reads dimensions from the end of each row.

## Measurements

The digital source contains 38,807 rows and the analog source 10,820. All 49,627 summary IDs were distinct. The importer withholds 28 rows whose model codes do not contain three uppercase Latin letters followed by four hexadecimal digits. The remaining **49,599 reports** contribute to **29,015 groups** across **22,048 model codes**. Group keys are code, maker label, analog or digital input, resolution and diagonal. The 20,584 additional reports within existing groups increase support only. None establishes a separate product.

| Field | Present in accepted reports | Blank | Withheld |
|---|---:|---:|---:|
| Resolution | 49,542 | 48 | 9 |
| Diagonal in inches | 48,564 | 1,029 | 6 |
| Reported year made | 44,399 | 5,131 | 69 |

The supported resolution format requires two integer axes of 100 to 99,999 pixels. One 1×1 and eight zero-width readings fall outside it. Six diagonal cells were truncated. Diagonals require a positive number with one decimal place. Year support is limited to 1990 through the publication year, 2026. The 69 later values are withheld. Years within a group are reduced to support count and earliest and latest reported values. Missing values stay unknown and cannot create a disagreement.

- 1,078 codes have multiple known resolutions and 1,249 have multiple known diagonals. Their union is **1,778 disputed codes**.
- 3,284 codes appear under both input types. Seventy-four codes have different maker labels. Both flags are measured independently of dimensional disputes.
- These are counts of labels, measurements and reports in the publication. They establish no coverage denominator for the market or unique owner, panel or product count.

## API and reproduction

`GET /api/display-models?code=dela0e9&input=digital&q=1920x1080` returns matching codes with all their variants. More than one search term must match the same group. The optional `review` filter accepts `disputed`, `maker` and `missing`. `total` counts matching codes before pagination. Results contain up to 15 codes starting at `offset`. Edition-level `coverage.raw`, `evidence`, `groups`, `codes` and `disputed` stay fixed under filtering. The page includes the revision URLs, source digests, publication time and both retrieval timestamps.

Stage only the pinned `DigitalDisplay.md`, `AnalogDisplay.md` and `LICENSE` under their original filenames in one local directory. Run the offline converter from the repository root.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/energy/pack-displays.ts /absolute/path/to/tables
```

The converter checks all three SHA-256 digests and regenerates each file in memory for byte comparison. Append `--write` to recreate the reviewed release. Each JSON line records code, manufacturer label, input, resolution, diagonal, report count, dated count, first year and last year. The server verifies the pinned manifest and 11 partitions before publishing results. Missing or corrupt data yield HTTP 503. A new revision requires review of rights, schema, losses and reconciliation counts.
