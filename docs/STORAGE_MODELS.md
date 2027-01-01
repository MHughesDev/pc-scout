# Storage model and capacity evidence

Open **Specifications → Components & standards → Storage model lookup**.
The lookup searches the HDD, NVMe and SSD summary tables from
[Linux Hardware SMART](https://github.com/linuxhw/SMART/tree/cd6494d06b41f16820ff4268cb9edbb77565190e).
The [attributed adaptation](../apps/server/src/storage-models/data/LICENSE.md)
is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Search `970 evo plus` and select Samsung. The NVMe table has four reported
capacities for that label. Filtering to 500 GB returns a group with 1,213 source
reports. This indicates support for a published label and capacity. Reports can
overlap, and the same physical device may occur in multiple reports.

## Scope and reconciliation

| Publisher table | Raw rows | Conflicting rows | Repeats collapsed | Other exclusions | Retained source reports | Groups |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| HDD | 115,367 | 130 | 0 | 8,555 | 106,682 | 3,350 |
| NVMe | 80,722 | 309 | 0 | 23,496 | 56,917 | 1,975 |
| SSD | 81,661 | 789 | 3 | 15,001 | 65,868 | 2,674 |
| All | 277,750 | 1,228 | 3 | 47,052 | 229,467 | 7,999 |

1. Reconcile source report keys in memory across all three summary tables.
   Withhold **all** rows for each of 437 keys associated with multiple label,
   size or class tuples, including earlier copies. Collapse repeated keys with
   identical tuples. Unused metrics do not contribute to identity.
2. Reject missing, malformed, visibly truncated or generic names, unclear maker
   labels and conflicting explicit GB/TB claims. The capacity check uses 1,000 GB
   per TB. Capacity labels in results remain exactly as reported.
3. Withhold competing makers for the same class, model and size, and competing
   classes for the same maker, model and size. Conflict checks ignore case.
   Group by exact class, maker, model and size. Exclude groups supported by fewer
   than two source reports. Each excluded row contributes to one reason only.

The published release has 214 maker strings, 104 capacity strings and 420
class/maker/model labels with more than one reported capacity. Variations in
case, upstream abbreviations and aliases can remain. SSD as a table name does
not identify an interface. The source has no denominator for worldwide hardware
coverage and no per-group verification date. Keep this evidence out of unique
SKU counts, compatibility checks, live inventory, pricing, reliability measures,
market-share estimates and comparisons of device lifetime. Looking up a group
does not refresh it.

## Local API

`GET /api/storage-models` accepts optional `q` (up to 100 characters, all
space-separated terms), exact `kind` (HDD, NVMe or SSD), exact `maker` and
`size`, and a nonnegative `offset`. The response contains `total` matching
groups and at most 25 `items` in stable publication-class and label order.
`reports` is the retained source report count for the exact group. `sizeCount`
includes all capacities appearing with that class, maker and model in the
release, even if other sizes are filtered out.

`coverage` describes the entire release. Each entry in `coverage.classes`
reconciles `raw = conflictRows + duplicates + excluded + evidence`. It includes
exclusion reasons, the input and output digests, and the number of retained
groups. The loader verifies the manifest and each class file, checks row
shape, minimum support and reconciliation, and returns HTTP 503 on damage.

## Rebuild offline

Use Python 3.10 or later. Stage only `All_HDD.md`, `All_NVMe.md`, `All_SSD.md`
and `LICENSE` from the linked revision outside the repository. Preserve original
bytes. Do not follow individual report links or commit any raw inputs.
Run these commands from the project root with `source_dir` pointing to that
directory.

```sh
python3 -B -m unittest discover -s scripts -p test_storage_models.py
staging=$(mktemp -d)
python3 -B scripts/storage_models.py "$source_dir/All_HDD.md" "$source_dir/All_NVMe.md" \
  "$source_dir/All_SSD.md" "$source_dir/LICENSE" "$staging/out"
diff -rq --exclude=LICENSE.md --exclude=.gitattributes apps/server/src/storage-models/data "$staging/out"
```

Each JSON Lines record contains only maker, model, reported size and count.
No report keys, system details, individual report links or reliability columns
are published. The generator requires the reviewed license and file hashes.
For a newer release, review the terms, input format, exclusions and all count
changes before updating the revision, hashes, generated aggregates, attribution
and test expectations. Run `pnpm verify` and restart the server after replacing
the immutable snapshot.
