# TechFuel HQ observation extracts

Adapted from Lowell K. Wood IV, **TechFuel HQ**, published under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Retrieved January 1, 2027. Credit each dataset page below when using its data. The publisher updates the same links in place.

| Dataset | Version | CSV rows | Discovery only | Missing method | Conflicts | Retained |
|---|---|---:|---:|---:|---:|---:|
| [GPU](https://techfuelhq.com/data/gpu-price-index/) | 2.1.1 | 435 | 115 | 0 | 0 | 320 |
| [CPU](https://techfuelhq.com/data/cpu-price-index/) | 1.0.0 | 230 | 0 | 0 | 0 | 230 |
| [Desktop DDR5 kits](https://techfuelhq.com/data/ram-price-index/) | 2.1.1 | 756 | 414 | 0 | 0 | 342 |
| [SSD](https://techfuelhq.com/data/ssd-price-index/) | 2.1.1 | 468 | 137 | 5 | 8 | 318 |
| [HDD](https://techfuelhq.com/data/hdd-price-index/) | 2.1.1 | 320 | 35 | 0 | 0 | 285 |
| [Mini PC](https://techfuelhq.com/data/mini-pc-price-index/) | 1.0.0 | 256 | 0 | 0 | 0 | 256 |
| [OLED monitor](https://techfuelhq.com/data/oled-monitor-price-index/) | 1.0.0 | 254 | 0 | 0 | 0 | 254 |

Each JSON file records the SHA-256 of the original observations CSV published on its dataset page. The parser selects dated Newegg affiliate catalog asks. It omits discovery records, index metrics, list prices, outside quotations and retailer links. Five November 26 SSD rows lack a published daily method. Eight Kingston titles contain both SNV3S/2000G and SNV2S/2000G. Both sets are withheld.

Each row stores a UTC day, group ID, method version from that day's table, zero-based title index and USD cents. The group contains the publisher label followed by source fields in CSV order up to the first price or title field. Group IDs identify model comparisons and may span different retailer SKUs. Zero RAM on a mini PC is the publisher's barebone indicator. Displayed names can be truncated. Seller, condition and checkout availability remain unknown.
