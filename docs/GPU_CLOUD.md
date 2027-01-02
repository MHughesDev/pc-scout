# Cloud GPU specifications and rental estimates

Data from [GetDeploying](https://getdeploying.com/gpus), [GPU models and specifications](https://getdeploying.com/dataset/gpu-models) and [GPU rental price history](https://getdeploying.com/dataset/gpu-prices), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). PC Scout joined the two files in a compressed JSON container with edition details, validated the fields, and provides filtered views. All records and missing fields are retained. GetDeploying does not endorse PC Scout. Links to datasheets are citations only. The dataset license does not extend to those documents, the rest of the website or the commercial API.

## Pinned public edition

On January 2, 2027 UTC one review read the publisher's robots file, both dataset pages and both JSON files with five HTTP 200 responses. The JSON inputs totaled 4,649,809 bytes. The public dataset paths were allowed, and both pages and source files indicated CC BY 4.0. No API endpoint, purchasing service or paid subscription was used. This was a single capture. There is no evidence of continuous operation.

| File | Edition | SHA-256 of retrieved bytes |
| --- | --- | --- |
| [gpu-models.json](https://getdeploying.com/dataset/gpu-models/gpu-models.json) | 2026-12-28 | a22528767be56ed1e0aaa033ca7491b64e8a732e56aea415855150394cda5e06 |
| [weekly.json](https://getdeploying.com/dataset/gpu-prices/weekly.json) | 2027-01-01 | 32417bb882634cffc2ea9b07c0feb2a3949b5472eadf2eab413e998b3cfa3626 |

All 132 variants across 126 models have a memory capacity. The 122 unspecified form factors remain null. Capacity matters for identifying the two PCIe and two SXM A100 variants. A weekly estimate refers to an entire model and cannot identify a specific board. All 120 rental models appear in the specifications. Six specification models have no rental series.

The JSON has 5,123 model-weeks across 87 Monday dates from 2025-05-05 through 2026-12-28. The publisher page describes a shorter 53-week window. The reader retains the dates in the file and checks them against the JSON's own first and latest week. A date in the series does not establish complete coverage for every model. The final week is provisional.

The 18,358 aggregate statistics are USD per GPU per hour. There are 10,320 RESERVATION rows including 553 with unknown duration, 4,829 ON_DEMAND, 2,843 SPOT, 351 CUSTOM, 10 RESERVATION_12_MONTH and 5 ON_DEMAND_MINUTE. Billing labels and commitment lengths remain separate. These estimates establish no purchase price, binding quote, settlement or verified inventory. Neither the rows nor the underlying providers count as PC Scout offers or active merchants.

## Query the edition

Use the installed Node toolchain from `apps/server`. These commands work offline and never contact a cloud provider.

```sh
node --import tsx src/components/gpu-cloud/cli.ts --q=A100
node --import tsx src/components/gpu-cloud/cli.ts --view=rates --q=A100 --billing=RESERVATION --months=12 --limit=5
node --import tsx --test test/gpu-cloud.test.ts
```

Use the same keys on the local API, for example `GET /api/components/gpu-cloud?view=rates&q=A100&week=2026-12-28`. The default `models` view searches vendor, name, model ID, VRAM size, memory technology, form factor, architecture and market class. The `rates` view searches only name, vendor and model ID. Filter rates by exact `billing` label, `months` (1–120) or a Monday `week` in YYYY-MM-DD. Unspecified commitments never match a month count. Both views accept `q` up to 100 characters, `offset` from 0 through 60,000 and `limit` from 1 through 50 (default 20). Counts describe the full edition while total counts the matching rows.

## Optional private refresh

Set `PC_SCOUT_GPU_CLOUD_DIR` to a dedicated persistent private directory using an absolute path. Leave it unset to read only the bundled edition. With permission for both dataset files and their retention, run `node --import tsx src/components/gpu-cloud/cli.ts --refresh` once. Use the same directory for the server and CLI. The server loads a single consistent pair on first query. Restart it after a refresh to use the latest stored pair.

One explicit attempt per directory per UTC day covers the policy, both metadata pages and both fixed JSON files under a 90-second deadline. The shared wire budget, when configured, needs provider `gpu-cloud`, host `getdeploying.com` and channel `publication`. Requests have a 1.5-second gap and no redirect or automatic retry. Retry-After can delay the next day. No browser action can trigger a refresh. New pairs require matching dates and row counts, current license and attribution, complete keys, and a rental snapshot less than eight days old at collection. The bundle remains a dated reference. The publisher supplies no independent byte digest in the JSON. The recorded checksums pin local copies.

The store appends new editions to its own `.catalog.sqlite` in the dedicated directory. Preserve it and its daily reservations across upgrades. Counts of additions and revisions compare to the immediately preceding view. Dropped rows may have rolled outside the publisher window. The absolute new-key baseline was 132 variant and 18,358 aggregate rental keys for this publisher, with zero row exclusions or key conflicts. Replaying all five captured responses from the pinned review against that edition added and revised zero keys. A second same-day attempt dispatched zero requests. This replay used local responses. It did not establish a second live observation.

If validation, lease checks or insertion fail, the entire new pair is withheld. Inspect the problem and wait for the next permitted window. A changed same-date file needs review. To return to the shipped view, stop refreshes, unset the directory for readers and restart the server. Retain the original private store and any shared request authority. This collector does not start a daemon or grant distribution rights to other sources.
