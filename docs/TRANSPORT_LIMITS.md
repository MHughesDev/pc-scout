# Provider response limits

PC-140 covers packages/providers/src. To reproduce the audit, search that tree for text(), json(), arrayBuffer(), getReader(), transportFetch and fetch(. The generic HTTP transport had an unbounded Response.text() fallback for successful API, credential and detail documents. Policy checks and strict readers already used boundedText. All adapter JSON parsing follows decoding. A body read cannot authorize additional requests. Non-success responses only need their headers. Market publications use separate, file-specific validators and schedules.

| Route | Decoded bytes per response | Default attempt deadline |
| --- | ---: | ---: |
| Generic API, page, detail and credentials | 8,388,608 | 10 seconds |
| Feed and strict origin | 8,388,608 | 10 seconds |
| Access policy | 524,288 | 5 seconds |
| HTTP error or partial content | 0 body bytes processed | Same as originating request |

Wire compression can make Content-Length much smaller than decoded size. Enforce the cap during streaming and validate completion for unencoded responses with a length. Keep provider-specific deadlines and cancellation active until decoding finishes. Refuse invalid UTF-8, unexpected partial ranges and stalled bodies. Count a failed attempt toward existing limits. No additional retries for a body failure.

On Linux x64 with Node 24.24.0 the dedicated five-test process reached 103,064 KiB peak child RSS including runtime and fixtures. This is process memory, not a per-request limit. The 8,388,608-byte response finished with a split euro sign intact. The 8,388,609-byte decoded stream with a misleading five-byte encoded length canceled once. Five malformed requests produced exactly five wire attempts and no cache entries. A stalled body canceled once at a 20 ms test deadline even with unresolved underlying cancellation. The 503 fixture preserved 3,600 seconds of publisher delay without a second request. The guard and retail access suites also passed. No real provider was contacted. To roll back, stop callers and revert the reader changes before reopening service. Keep all durable pauses in place.
