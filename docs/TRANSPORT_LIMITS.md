# Provider response limits

PC-140 covers packages/providers/src. To reproduce the audit, search that tree for text(), json(), arrayBuffer(), getReader(), transportFetch and fetch(. The generic HTTP transport had an unbounded Response.text() fallback for successful API, credential and detail documents. Policy checks and strict readers already used boundedText. All adapter JSON parsing follows decoding. A body read cannot authorize additional requests. Non-success responses only need their headers. Market publications use separate, file-specific validators and schedules.

| Route | Decoded bytes per response | Default attempt deadline |
| --- | ---: | ---: |
| Generic API, page, detail and credentials | 8,388,608 | 10 seconds |
| Feed and strict origin | 8,388,608 | 10 seconds |
| Access policy | 524,288 | 5 seconds |
| HTTP error or partial content | 0 body bytes processed | Same as originating request |

Wire compression can make Content-Length much smaller than decoded size. Enforce the cap during streaming and validate completion for unencoded responses with a length. Keep provider-specific deadlines and cancellation active until decoding finishes. Refuse invalid UTF-8, unexpected partial ranges and stalled bodies. Count a failed attempt toward existing limits. No additional retries for a body failure.
