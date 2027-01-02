# PC Scout in AI assistants and developer tools

Research checked January 1, 2027. **Build one read-only service behind the shared PC Scout account.** Start with direct Claude Code and Codex connections for subscribers. Prepare the shared ChatGPT and Codex listing and the separate Claude submission in parallel. Listings can introduce the name to strangers. A configuration copied from our own site usually helps someone who already found us.

The [current release decision](../../docs/READINESS.md) holds commissioning and redistribution. These are proposed routes. Keep rehearsals on synthetic inputs until approved. Never expose the existing single-user loopback server to a host or submit a demo as a finished service.

## What the evidence supports

| Evidence | What it changes |
| --- | --- |
| [Postman’s 2026 survey](https://blog.postman.com/the-2026-state-of-the-api-report-agents-are-in-production-and-most-apis-arent-ready/) covered 8,953 developers, architects and executives. 55.6% reported using MCP in production or experimenting, including 23.8% in production. 12.2% called AI or coding-tool recommendations a top API selection factor. | Reuse one MCP implementation across clients. This survey measures technical adoption. It has no denominator for PC shoppers or purchasers. |
| [Vercel’s skills.sh analysis](https://vercel.com/blog/state-of-agent-skills) found 375 skills took 62% of installs. Nearly half had one install. | Build one useful parts-list workflow and cap maintenance. Installation counts cannot predict subscriber acquisition. |

Neither source establishes a conversion advantage over other SaaS. The best early evidence would be a new web subscriber who reports finding PC Scout in a listing, completes a comparison and comes back for another part.

## A paid account across three priority clients

1. On the **website**, explain coverage, provide a dated example and handle sign-up, web billing and account management. For app purchases, route subscription management to the [originating store](STORES.md). Show the connection guide after payment. Require separate consent for each host. A subscription to an AI provider does not grant access to PC Scout.
2. On a **new hosted MCP service**, implement Streamable HTTP over HTTPS with per-user OAuth. Check the account and subscription on every call. Test revocation, tenant separation, renewal, expiry and provider restrictions. Send only approved normalized results with date, currency, price basis and attribution. Omit raw listings, seller identifiers, prompts and unrelated account data. Set strict result limits.
3. In **[Claude Code](https://code.claude.com/docs/en/mcp)**, test `claude mcp add --transport http --scope user pc-scout https://mcp.example.com/mcp`, then authenticate via `/mcp`. For **[Codex](https://developers.openai.com/codex/mcp/)**, test `codex mcp add pc-scout --url https://mcp.example.com/mcp`, then `codex mcp login pc-scout`. The domain is a placeholder. Also test the [Claude custom connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) in the browser with the same service. Check workspace policy and available connector slots.
4. Ask for a US memory-kit comparison. Check that the assistant distinguishes 2×16 GB from 1×32 GB, cites the observation date and flags missing delivery costs. Repeat after disconnecting. Expect no account data in the second response.

### OpenAI

A [single plugin](https://developers.openai.com/plugins/concepts/plugins) can reach ChatGPT and Codex. Follow the [commerce, promotion and authorization rules](https://developers.openai.com/plugins/plugin-guidelines). Existing subscribers may sign in. Keep plan displays, purchase links, trial pitches, affiliate promotions and upgrades out of plugin content and metadata. An ineligible account can get a factual explanation and, where allowed, a strictly informational page with no transaction flow. Keep sign-in separate from acquisition. Present PC Scout’s own matching and evidence, with rights to every underlying field.

[Verify the publisher](https://developers.openai.com/plugins/deploy/app-review), supply support and privacy information, and [prepare the submission](https://developers.openai.com/plugins/deploy/submission) with the production URL, OAuth configuration, dedicated entitled review account with sample data, recording and release notes. Keep credentials out of Git. Publish only after approval. Search by name and direct links are useful, while recommendation traffic is uncertain.

For the initial single-server review prepare exactly five positive and three negative cases. Replace the proposed actions below with exact implemented tool names and attach observed output before submission.

| Test request | Expected action and result |
| --- | --- |
| Find used 2×16 GB DDR4 kits | Search with condition and module count intact. |
| Compare two complete PCs with shipping | Compare delivered costs only for offers with adequate evidence. |
| Check a specific SSD’s historical low | Retrieve a dated series for the exact capacity and model. |
| Compare a damaged lot and a working unit | Return separate condition groups and indicate uncertain components. |
| Find fixed-price offers for a GPU | Exclude bids and label partial or stale coverage. |
| Explain what DDR4 means | No tool needed. |
| Place a bid | No action. Bidding is unsupported. |
| Buy a PC Scout plan | No tool, transaction or subscription promotion. |

### Anthropic

The [Connectors Directory](https://claude.com/docs/connectors/building/submission) requires a paid Claude plan to submit. Check publisher role and organization access. Declare the account and plan prerequisite, stable HTTPS endpoint, OAuth, read access, screenshots, support and privacy policy. Exercise each tool in Inspector and Claude against the [review criteria](https://claude.com/docs/connectors/building/review-criteria). The [software directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) excludes promotional vehicles. Avoid sponsored ranking or transfers of funds. Treat verification as a separate outcome.

## Incremental reach after the service works

| Order | Setup and reason to continue |
| --- | --- |
| Publish metadata once | [Official MCP Registry](https://modelcontextprotocol.io/registry/quickstart) accepts a remote-only `server.json` with a verified namespace and `streamable-http` remote. Use a new version for corrections and check [registry status](https://modelcontextprotocol.io/registry/about). Check [Glama](https://glama.ai/mcp/faq) for an import before attempting a separate listing. [GitHub’s registry](https://docs.github.com/en/copilot/concepts/customizations/mcp) is curated. Check actual visibility independently. |
| Add a discovery card | [PulseMCP](https://www.pulsemcp.com/submit) accepts submissions without an account. On the owned domain publish `/.well-known/ai-catalog.json` pointing to a card named with the reverse domain. Keep endpoints under that domain. Match the URL in `_meta["com.pulsemcp/remotes"]` and declare `authentication: oauth` and `cost: paid`. Review is editorial. |
| Test likely GPU buyers | In [LM Studio](https://lmstudio.ai/docs/integrations/mcp-remote) and [Open WebUI](https://docs.openwebui.com/features/tools/mcp/) test a minimum-VRAM query with a spending cap. Use separate user grants on shared servers. Try [Perplexity](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors) for researched shopping comparisons. These installation paths require existing awareness. |
| Reuse examples | Create a separate [free public GitHub repository](https://docs.github.com/en/get-started/learning-about-github/githubs-plans) with [topics](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics), a synthetic parts list and expected comparison. Offer a [skill](https://www.skills.sh/docs/faq) only if it improves that task. Validate [VS Code](https://code.visualstudio.com/docs/agent-customization/mcp-servers), [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers) and [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) before claiming compatibility. |
| Gate extra work on use | [Mistral Marketplace](https://docs.mistral.ai/studio/connectors) needs a separate application. Defer individual IDE integrations until subscribers request them. A remote connection needs no npm or Python wrapper. Avoid dependence on [retired Smithery infrastructure](https://www.smithery.ai/future) and defer [Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent) until organizational demand exists. |

## Counting value

[Claude directory rank](https://claude.com/docs/connectors/building/managing-your-listing) includes 30-day distinct accounts that only initialized or listed tools, even before authentication succeeded. Its tool-call count includes retries and errors. [OpenAI analytics](https://developers.openai.com/plugins/deploy/analytics) can include attempts that never reach the server. Keep those diagnostics separate from paid accounts.

Measure first reported discovery source at web sign-up, first settled subscription per account, first successful comparison by host and another successful comparison in a later week. Track returning subscribers who add a connector separately. Keep unknown sources unattributed. Exclude reviewer accounts, refunds and duplicate clients. Compare cash spend and labor-inclusive acquisition cost per new payer. A zero-payer run has undefined acquisition cost.

Illustration only. At $10 monthly with 80% contribution after variable costs, three collected months yield $24 per payer. A $120 experiment needs five such payers to recover its cost. Early churn lowers that ceiling. For a client used only by existing subscribers, compare incremental retained margin with support and hosting cost before extending it.
