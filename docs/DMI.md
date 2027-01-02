# Linux and BSD hardware summaries

PC-174 adds 4,148 searchable reference rows in three historical editions. These projects report sampled hardware. A match does not establish a retail SKU, current availability, manufacturer rating, compatibility or market share. No row enters inventory or valuation.

## Editions and attribution

Credit the Linux Hardware Project, BSD Hardware Project and their contributors under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The API includes the source, license, credit and changes. PC Scout selected the summary tables, discarded report and probe columns, withheld unclear labels, trimmed cells, changed blank values to null, and collapsed exact repeated rows within each table. Preserve this attribution with derivatives. No endorsement is implied.

| Source and pinned revision | GitHub Last-Modified UTC | README bytes | LICENSE |
| --- | --- | ---: | --- |
| [Linux DMI](https://github.com/linuxhw/DMI/blob/57b21bc6fdd863380e99c228c22aafcd1509528c/README.md) | 2025-01-06 | 105,607 | [CC BY 4.0](https://github.com/linuxhw/DMI/blob/57b21bc6fdd863380e99c228c22aafcd1509528c/LICENSE) |
| [BSD DMI](https://github.com/bsdhw/DMI/blob/4b999a3c33eb3348af14bcd29298e58d126a3588/README.md) | 2025-01-06 | 103,101 | [CC BY 4.0](https://github.com/bsdhw/DMI/blob/4b999a3c33eb3348af14bcd29298e58d126a3588/LICENSE) |
| [Linux LsCPU](https://github.com/linuxhw/LsCPU/blob/b0dfbec10bf5d0a92dbd6bb79860f374a50dc83d/README.md) | 2022-03-21 | 344,486 | [CC BY 4.0](https://github.com/linuxhw/LsCPU/blob/b0dfbec10bf5d0a92dbd6bb79860f374a50dc83d/LICENSE) |

The implementation records the [API review times and byte digests](../apps/server/src/components/dmi/intake.ts). All three 18,656-byte license files matched the same CC BY 4.0 digest. On January 2, 2027 UTC the final reproduction pass read six pinned files from the public GitHub contents API, totaling 609,162 decoded bytes. It reopened the sanitized 44,267-byte Brotli bundle and verified all 4,148 additions against an empty target. Replaying the same edition added zero. These figures cover the reproduction pass only. Source discovery and review were separate. No paid API, individual reports, recurring worker or device-level imports were involved.

| Project | Group | Input | Withheld | Exact repeats | Retained |
| --- | --- | ---: | ---: | ---: | ---: |
| linux | cpu | 250 | 0 | 0 | 250 |
| linux | memory | 250 | 3 | 0 | 247 |
| linux | battery | 250 | 15 | 0 | 235 |
| bsd | cpu | 250 | 3 | 0 | 247 |
| bsd | memory | 250 | 3 | 0 | 247 |
| bsd | battery | 250 | 10 | 0 | 240 |
| lscpu | cpu | 2,711 | 0 | 29 | 2,682 |
| **Summary rows** | | **4,211** | **34** | **29** | **4,148** |

Each retained key is the project, pinned revision, group and one-based source data row. A duplicate has identical retained cells within that table after trimming. Different values under the same name stay separate, with no automatic choice between conflicting measurements. Across projects 420 distinct group, nonblank maker and model combinations match after lowercasing. Do not add computer counts across rows or projects. Withheld rows had missing model names, unsupported characters or identifier-like labels. A truncated label remains incomplete. Review all changed inputs before admitting another edition.

DMI Count measures computers reported with a device. LsCPU has no such column. Its Cores can include logical CPUs. Its maximum clock, caches and BogoMIPS describe selected reports, with no guarantee of a stock configuration. Cache suffixes and memory units retain the publisher's spelling. Edition-wide missing counts are available in coverage, including 1,233 missing LsCPU L3 values.

## Offline search

Run from apps/server. No network request occurs for these commands.

```sh
node --import tsx src/components/dmi/cli.ts --q "Samsung M471" --group memory --limit 5
node --import tsx src/components/dmi/cli.ts --source lscpu --q "1135G7"
node --import tsx --test test/dmi.test.ts
```

The local GET route `/api/components/dmi?q=Samsung%20M471&group=memory&limit=5` uses the same search. Every term must match maker, model or field values. Filter by source or group using the table names above. Query length is at most 100 characters. Offset ranges from 0 through 10,000 and limit from 1 through 50, defaulting to 20. The response includes the complete filtered count, a page in source order, and edition-wide coverage. Missing or damaged bundles return HTTP 503.

## Reproduce the reviewed edition

Only after reviewing the current [GitHub contents API](https://docs.github.com/en/rest/repos/contents#get-repository-content), access rules, available quota and license scope, use a trusted local staging directory supporting hard links. For an enrolled [request budget](REQUEST_BUDGET.md) use publication provider `dmi` and host `api.github.com`. Share the applicable GitHub quota with other callers. Keep this manual job separate from unattended collection.

```sh
node --import tsx src/components/dmi/cli.ts --fetch-pinned /private/staging/summary.json.br
node --import tsx src/components/dmi/cli.ts --file /private/staging/summary.json.br --q "1135G7"
```

Reads run serially at least 1.1 seconds apart with a 20-second deadline each. No credentials, redirects, automatic retries or user-provided URLs are accepted. A quota refusal, changed license or byte mismatch stops the pass. Honor publisher pauses before a new run. An enrolled budget retains pauses across processes. Existing destinations are read-only and must match the exact sanitized release digest. The writer validates a temporary file before linking the final name. An interrupted pass may leave an unreferenced temporary file. Stop the importer before discarding its staging directory. The server always reads the reviewed bundle in Git. Roll back by reverting that edition and its digest together, then restart the reader.
