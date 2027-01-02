# Read the publication calendar

From apps/server run `node --import tsx src/market/calendar/cli.ts` for the packaged evidence. Append an absolute market directory to include local editions. The command uses no provider requests or credentials, opens no scheduler and creates no files. Exit 1 indicates a withheld or incomplete source. Exit 2 indicates invalid input or a failed audit.

The recovery interface is `calendar(root, asOfMs)` in index.ts. Pass null for the bundles. The cutoff evaluates publication periods on current manifests, without reconstructing earlier file states. The pure classifier accepts one validated manifest and a UTC cutoff. Read intervals and candidates per source. Check permissions, schedule, pinned publisher manifest, retention window, cooldowns and sibling budgets independently before any recovery. Discard a plan if its inputs change.

- Weekly inventory covers the complete PC-79 index. Only whole internal weeks within the 26-week automatic window, confirmed by the index with no local conflict, merit a manifest check. A candidate does not prove availability. A revised local edition, superseded download or individual unpriced day needs no new week.
- Later catalog or identifier days replace older editions. Never use one day's IDs on another date. A missing identifier file with today's matching storage date merits a check only for today.
- Storage uses the sealed history prefix. The model series measures observed group-days. An interior date with no accepted values does not prove a missing release. Missing dates beyond the last confirmed edition and the ongoing period have no inferred prices. Routine daily refresh eligibility remains with the worker.
- January 1 bundled evidence includes 12 weeks with 68,376 original lows and 1,813 unpriced cells. The seven model series have 2,005 group-days, no accepted prices on December 5, 7 or 21, and 15 potential daily catalog overlaps. These are distinct from 209 daily catalog asks, 6,483 storage asks and 241 existing rows with seller identifiers. No additional inventory is created.

See the [publication worker](../../../../../docs/PUBLICATION_WORKER.md) for attribution and schedule details. No schema migration or rollback action is needed to remove this reader.
