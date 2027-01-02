# Reader admission and recovery space

The inventory measurement endpoint coalesces callers onto one read-only worker. Its multi-query snapshot can prevent a checkpoint from copying recent frames. Before starting and once per second while active, the owner checks free storage and the WAL. This guard targets the full measurement worker. Ordinary short page reads, external SQLite readers and operator maintenance are outside its control.

| Setting | Default | Purpose |
| --- | ---: | --- |
| PC_SCOUT_READ_RESERVE_BYTES | 67,108,864 | Protected free space plus an additional 8 MiB sampling margin |
| PC_SCOUT_READ_WAL_BYTES | 268,435,456 | Start checking whether frames are blocked |
| PC_SCOUT_READ_MAX_MS | 120,000 | Reader lifetime ceiling, also the maximum accepted effective setting |

Use positive decimal integers. Set the reserve for the installation's backup, restore and burst requirements. A failed check defers admission or terminates an existing worker. A delayed native call can postpone worker exit. Late results are discarded. The existing HTTP 503 response remains retryable. Inspect disk capacity and stop other long readers, then allow normal checkpoints to drain. Do not delete sidecars or lower synchronous durability. A drained WAL may retain allocated bytes for reuse. Measure frames before inferring a stall. To reverse a tuning change unset the three settings and restart the server.

Run `node --import tsx bench/wal-pressure.mjs` in apps/server. Linux x64 Node 24.24.0 on memory-backed scratch, eight waves of 128 synthetic 4 KiB blobs. Budget 16 MiB WAL with 128 MiB reserve, 30 seconds. All eight passive checkpoints encountered a pinned reader. The original snapshot remained empty and fresh heavy reads were deferred at the 256 KiB test threshold. Peak WAL was 4,820,432 bytes, worst reserve margin 2,988,466,176 bytes, writer p95 10.64 ms (eight samples). Copied frames increased from 2 to 1,170 of 1,170 after drain. Allocated WAL stayed at its peak until close. Reopen recovered 1,024 rows with integrity ok and zero WAL bytes. Synchronous stayed at 2. This small test does not establish a production deadline or a power-loss guarantee.
