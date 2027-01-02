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
