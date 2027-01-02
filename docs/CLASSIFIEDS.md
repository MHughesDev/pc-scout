# Community and local listings

PC-17 reviewed public access documentation on 2026-12-31. No community search, city feed or listing was requested. Tests use generated posts and intercepted HTTP calls. City names, regions and configured community names are discovery metadata. None establishes availability of a feed or current stock.

## Craigslist

[Craigslist terms](https://www.craigslist.org/about/terms.of.use/en) require a separate license for software interaction and collection. All 26 city entries are disabled, have no fetch callback and advertise no native filters. The old speculative RSS requests were removed. Neither a public search page nor an RSS parameter establishes authorization. Do not collect or copy postings into PC Scout without a license covering that use.

The [city directory](https://www.craigslist.org/about/sites) includes nearby Joplin and Springfield in Missouri, Fayetteville and Fort Smith in Arkansas, Tulsa in Oklahoma and Kansas City in Missouri. These six regions supplement the existing 18 US and two Canadian entries. Site selection does not imply a seller is within a pickup radius. Category coverage, languages, access, licensing cost and current feed availability are unverified for every city. The 20 other regional classified catalogs remain demo-only.

## Reddit

The [Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy) requires explicit approval. The [Data API Wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) describes OAuth, client identification, rate limits and deletion requirements. The adapter uses the [subreddit search API](https://www.reddit.com/dev/api/#GET_search). No anonymous JSON or HTML fallback is provided.

Only enable for a free, approved external application with permission for this purpose and scope, including local history. The operator must independently handle deletion of removed content throughout the application, including retained observations and backups. This adapter skips deleted or removed posts on input. It cannot erase past observations automatically. Leave access unconfigured without a separately managed deletion process. An environment variable does not confer permission.

The server requires all of the following for a live request.

- `PC_SCOUT_MODE=live`
- `REDDIT_OAUTH_TOKEN` containing an authorized read token. Refresh is external. A rejected token does not trigger alternative credentials or a retry.
- `REDDIT_USER_AGENT` in Reddit's `platform:application:version (by /u/username)` format.
- `REDDIT_APPROVED_<SUBREDDIT>` set to `history-and-deletions-managed:backups-and-caches:YYYY-MM-DD:MINUTES` for each approved subreddit, using its uppercase name without the `r/` prefix. For example, `REDDIT_APPROVED_HARDWARESWAP` controls only r/hardwareswap. Use the last fully approved UTC day and the positive whole-minute maximum response window from the operator's documented process under that community's grant. Shorten the window if necessary. Act promptly even when time remains. The previous undated flag is no longer accepted. The adapter checks the exact declaration and user agent before any request.

| Search region | Configured communities | Price interpretation |
| --- | --- | --- |
| US | hardwareswap, homelabsales, buildapcsales | A bare $ defaults to USD. |
| Canada | bapcsalescanada | A bare $ defaults to CAD. |
| UK | hardwareswapUK | Require a supported unambiguous symbol or currency. |
| Global | hardwareswapEU, MouseMarket, monitorsales, AVexchange | A bare $ requires a recognized US or Canadian location tag. |

Parsing targets English sale and payment markers. Market availability, community existence, moderation rules, other languages and API scope remain unverified. Explicit recognized country and state or province tags such as `[US-MO]` or `[CAN-ON]` override community price context. Country tags describe seller location only when published in a sale title. Posts in deal forums do not identify the offer's seller.

Search uses the requested keywords or part category and otherwise defaults to `computer`. A shared host limit of one request per second applies across communities. Each request asks for up to 100 posts. At most five pages run within the caller's budget. Repeated or invalid cursors stop pagination. A later failure retains earlier accepted posts with a partial result flag. A quota exhaustion signal suspends subsequent requests for the reported reset period, with a ten-minute fallback. Monitor usage across other clients sharing the same grant.

Only priced sale or deal posts qualify. Ambiguous, wanted, traded, reserved, closed, removed, locked and archived entries are excluded. A current search hit alone is insufficient evidence of stock. An explicit availability flair, a same-currency shipping surcharge, pickup-only terms, selected fault and warranty phrases and a coarse location can survive normalization. The adapter returns the post title, ID and canonical post link without the slug. It omits author fields, post bodies, thumbnails and raw payloads. Text parsing can miss unusual wording, multi-offer posts and conditional charges. Check the original post before relying on a quote.

## Removal review on January 1, 2027

The [Developer Terms](https://redditinc.com/policies/developer-terms) cover changed or withdrawn data and related application content. The [Data API Wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) describes post and account deletion handling. No approved application, per-community scope, account-specific deadline or independent process for external copies was supplied. Keep all nine sources unconfigured. No posts requested, obtained or removed. Dates, exclusions, duplication, outstanding volume and freshness are unknown.

The dated setting is an attestation covering all caches, encrypted storage, history, backups, exports, restore controls and a separately operating deletion process. It cannot register an app, grant rights, poll notices or guarantee timely deletion. Do not enable collection if any of these obligations cannot be met. The adapter uses uncached authenticated requests, omits author metadata and rejects non-post envelopes, trade requests and apparent contact information. Free-form text still needs a suitable policy and review.
