# PC Scout on AWS

Target a paid PWA and a shared API for web, iOS, Android and optional AI clients. This is an **offline infrastructure preview**. No account, domain, credential, customer, data license, review, listing or spending authority comes with these files. No provisioning runs in CI. [Build order and gates](../../docs/plan/DISTRIBUTION.md) · [Client setup previews](../../integrations/README.md)

## What exists

- [CloudFormation](preview.yaml) specifies a private, versioned S3 bucket, signed CloudFront origin access and a **disabled** distribution. Use [site/](site/) for the original static marketing example. For the [customer PWA](../../docs/CUSTOMER_APP.md), use only the reviewed contents of `apps/web/dist-customer/` on a dedicated origin with root scope. Each preview has its own index.html and noindex directive. Keep them separate. Never put the collector app, user records, artifacts or a token into this cache. [AWS origin guidance](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)
- The HTTP API has no custom domain and its [default endpoint is disabled](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-disable-default-endpoint.html). A single POST route uses the reviewed regional Cognito pool and [JWT audience and scope checks](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html). Its scoped Lambda permission names the preview stage and route. Reject direct invocations from untrusted principals through account IAM. A Lambda event alone is **not proof** of a valid token.
- The [reader](../../apps/connector/src/lambda.ts) accepts only API Gateway v2 identity context, an access token with `pc-scout/read` and an unexpired, active entitlement checked on every request. It rejects browser Origin headers. It emits no-store JSON, uses stateless MCP, caps incoming bodies at 32 KiB and cannot scan or write either table. Its role has only GetItem and log stream writes. A client that sends Origin needs separate review and tests. Scope, logout, token audience binding and revocation still require end-to-end proof.
- The private PC-190 collector should stay on an isolated persistent writer, for example EC2 with encrypted EBS, after the host trial is approved. Keep SQLite and its journal local to that writer. The template does not provision it or export anything. No public access to the local Fastify process, supplier credentials, source archives or operator pages. Preserve PC-198/199 isolation and PC-202 commercial redistribution gates.

## Offline checks from repository root

Use the pinned pnpm version and Node 22.13+ for the workspace. The bundle targets Node 22 syntax and the proposed [Lambda runtime](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) is Node 24. Use Python 3 for packaging and cfn-lint for the optional schema check.

```sh
pnpm install --frozen-lockfile
pnpm --filter @pc-scout/connector test
pnpm --filter @pc-scout/connector build
python3 ops/aws/package.py
python3 -m zipfile -l apps/connector/dist/connector.zip
cfn-lint -r us-east-1 -t ops/aws/preview.yaml
```

The zip contains one bundled [index.js](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html) with handler `index.handler`. Package from a clean checkout. Record revision and digest, verify artifact bytes after any approved transfer, and pin the actual S3 object version in a private same-region versioned bucket. Never use a mutable latest key or commit the zip. cfn-lint validates the resource schema, without testing deployed services or permissions.

## Data boundaries

| Table and key | Reader accepts | Writer still needed |
| --- | --- | --- |
| Subscriptions, string `subject` | Cognito sub from this one pool. String `state` equal to `active` and numeric `paidUntilMs` greater than current UTC epoch milliseconds. Missing, canceled and invalid entries deny access. | Separate idempotent billing handlers for web, Apple and Google with verified transaction ownership, signed callbacks, replay and ordering controls, refund and cancellation handling, reconciliation and audit. Changing the pool needs a new mapping and migration. Never take subscription status from the caller. |
| ApprovedHistory, string `partNumber` | String `projection` containing a strict [JSON document](../../apps/connector/src/tools.ts) with case-sensitive matching, US, USD, attribution, revision, unexpired commercial MCP permission and at most 31 dated observations. | Independent rights-checked publisher. Verify each source, URL and allowed field against a grant, edition and expiry. Publish only unambiguous part numbers. Reject collisions across manufacturers, unsafe source text and disallowed destinations. Remove revoked editions promptly. The permission label alone cannot establish rights. |

These tables start empty. The reader exposes shared approved history only. Do not put private watchlists or client quotes in ApprovedHistory. Compare accepts matched quantities and user-provided USD costs. It cannot resolve variants or verify a merchant offer. No bidding, purchase or provider lookup exists. Server tests exercise a real SDK client against synthetic HTTP events. They prove neither hosted compatibility nor current marketplace approval. Recheck the newer [MCP protocol and authorization requirements](https://modelcontextprotocol.io/specification/latest/basic/authorization) before release. The pinned SDK test covers its negotiated revision, not every revision.

## Before any public route

1. Review an account, region, stack diff, domain, TLS certificate, monthly budget, alerts, log retention and deletion plan. Confirm regional quotas and enough unreserved concurrency for four reserved slots. The example region is for linting only. Obtain separate approval for hosting and spending. Review retained resources even after failed experiments.
2. Provide the approved same-region pool ID, resource audience, scope, verified package coordinates and version. Test access-token audience for the service specifically. API Gateway may fall back to client ID when aud is missing. Require resource-bound tokens before multi-client rollout. Supply protected-resource discovery and an appropriate 401 challenge, client registration or preregistration, PKCE, per-client consent, redirect allowlists, refresh and disconnect. A JWT route by itself does not implement MCP authorization. Test discovery errors, unauthenticated GET, timeouts, preflight policy and revoked access in each host.
3. Complete the hosted tenant, payment, publisher and release rehearsals. Confirm two paid accounts cannot cross-read, rejected requests cannot appear successful, no history can leak after grant withdrawal, and logs contain no bodies, tokens, seller or customer details. Add per-account quotas and billing abuse controls. Recheck access after refund and cancellation. Run PC-204 and an independent distribution review before enabling domains, indexing, submissions or other promotion.
4. On incident, remove the API mapping, disable distribution, disable access or publication as appropriate and revoke impacted sessions. Revert to the last tested artifact version and compatible edition. Retest denials before reopening. Restore billing truth from the ledger, never by re-enabling old access snapshots. Retain necessary evidence. Tables are retained on stack deletion and nonempty versioned buckets need separate retention review.

## Costs and channels

Track [HTTP API calls](https://aws.amazon.com/api-gateway/pricing/), [Lambda requests and GB-seconds](https://aws.amazon.com/lambda/pricing/), [DynamoDB reads, writes and storage](https://aws.amazon.com/dynamodb/pricing/), [CloudFront traffic](https://aws.amazon.com/cloudfront/pricing/), [S3 versions](https://aws.amazon.com/s3/pricing/), [identity](https://aws.amazon.com/cognito/pricing/), logs, backups, email, DNS, private collection and supplier fees. Free placement never guarantees free hosting. For example, 10,000 HTTP requests at 256 MiB and 200 ms billed each would use 500 GB-seconds. If all were authorized and 3,000 read history, expect 13,000 GetItem operations before retries. Billed strongly consistent read units depend on item size in 4 KiB increments. Measure real tool sessions including handshake calls before projecting cost. Throttles limit bursts, with no hard dollar ceiling.

[AWS Marketplace agent tools](https://docs.aws.amazon.com/marketplace/latest/userguide/integrating-api-ai-agents-tools.html) are a separate potential acquisition channel. Revisit only after repeat business customers request AWS purchasing. Resolve seller eligibility, metering, entitlements, fees and duplicate billing before offering a listing. Hosting on AWS creates no listing.
