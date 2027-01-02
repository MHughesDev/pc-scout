# Retained populations

A listing is one provider and external ID with a latest observation. A product is a distinct active canonical link on those listings. A product can cross groups. Counts use the same verified-active lifecycle and cutoff as Data health. Dated observations include the latest and all retained earlier observations attributed to their own labels and categories. Negative and future timestamps are counted separately. A historical label may have no current listings.

Pages hold at most 20 known labels in ascending normalized order. Every page repeats unknowns and distinct totals for the whole selection. Count those rows once. Pages rescan at the same inventory revision and cutoff using an exclusive last key. The reader visits product links in product index order, then unlinked listings, then history. It retains one previous product ID per selected group and evicts any group with 20 lower labels. This bounds result memory, with scan time proportional to retained rows. It measures only local retained evidence.

## Declarations and aliases

Maker and brand are distinct explicit structured claims. Duplicate keys, placeholders, title guesses and old snapshots with a single combined label stay unknown. Declarations are captured at normalization, screened for contact text, and normalized with the maker registry's NFC, spacing and ASCII case rules. A lost side channel (e.g. a serialized listing) yields unknown. Parser output, product links and seller identities are untouched. The brand table annotates matches to dated registry edges with their ID, version, citation, listings and observations. These are review candidates only.

Market is the provider region. Location is the listing's stated country. Shipping destinations use explicit territory codes only. Pickup-only, missing or malformed lists and pre-capture history stay unknown regardless of market, location or free shipping. These are claims, never confirmation of eligibility at an address. One listing can name several destinations and counts once in each, while the selection totals count it once.

## Inspect a gap

In Data health → Provider matrix choose a provider row and a category, then Show groups. The new section takes those selections as defaults. Its selectors can independently broaden or narrow the scope. Select the listing country, service region or shipping view to compare different kinds of regional evidence. Check unknowns first. A high unknown count may reflect older ingestion or missing source declarations. Compare newer observations before attributing gaps to a provider.

GET /api/collection/populations accepts the health matrix token, dimension (manufacturer, brand, market, origin or destination), optional provider and category, and the previous page's opaque next value as cursor. The service rejects a changed selection, expired token or changed revision with HTTP 409. Refresh measures. A busy or timed-out worker returns 503 without partial results. The worker reads the local file read-only and shares the matrix time and concurrency limits.
