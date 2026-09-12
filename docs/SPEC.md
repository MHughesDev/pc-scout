# PC Scout — Engineering Spec (v1: Search)

> One-shot search. Fired once, fanned out to every reachable listing source on
> earth, normalized into a single schema, deduped, ranked, and streamed back
> live while it happens.

**v1 scope:** the Search section only. Benchmarks is v2 — the data model
reserves space for it (`perfIndex`, `specs.*`) but no benchmark UI ships in v1.

---

## 0. The actual problem

Searching for a PC or a part is not a search problem, it is an **integration
problem wearing a search problem's clothes**. The hard parts, in order:

1. **Reach** — there are hundreds of places a listing can live, each with a
   different access story. Maximizing provider count is the product.
2. **Shape** — every provider returns a different JSON/HTML/XML shape, with
   different condition vocabularies, currencies, image URL conventions, and
   specs buried in free text.
3. **Truth** — the same physical machine is listed on 4 sites at 3 prices. The
   user should see one row, with 4 source badges.
4. **Latency** — a 200-provider fan-out has a p99 of "never". The UI must show
   value at 400ms and keep filling for 30s.

Everything below follows from those four.

---

## 1. System architecture

```
                                   ┌────────────────────────────────────┐
                                   │  apps/web  (React + Vite)          │
                                   │  ┌──────────┬───────────────────┐  │
                                   │  │ Search   │  Results grid /   │  │
                                   │  │ panel    │  list + status    │  │
                                   │  │ (facets) │  rail             │  │
                                   │  └──────────┴───────────────────┘  │
                                   └──────────────┬─────────────────────┘
                                        SSE       │  POST /api/search → stream
                                   ┌──────────────▼─────────────────────┐
                                   │  apps/server (Fastify)             │
                                   │  session mgr · SSE · REST facets   │
                                   └──────────────┬─────────────────────┘
                                   ┌──────────────▼─────────────────────┐
                                   │  @pc-scout/engine                  │
                                   │  fan-out · budgets · merge · rank  │
                                   └───┬───────────────┬────────────┬───┘
                    ┌──────────────────▼──┐  ┌─────────▼────────┐  ┌▼──────────────┐
                    │ @pc-scout/providers │  │ @pc-scout/core   │  │ cache / FX    │
                    │ runtime + catalog   │  │ normalize·dedupe │  │ rate limiters │
                    └──┬───┬───┬───┬───┬──┘  └──────────────────┘  └───────────────┘
                       │   │   │   │   │
             ┌─────────┘   │   │   │   └──────────┐
        ┌────▼────┐ ┌──────▼─┐ ┌▼─────┐ ┌─────────▼─┐ ┌──────────┐
        │Public   │ │Backend │ │Feed  │ │Storefront │ │HTML      │
        │  API    │ │  JSON  │ │RSS   │ │ platform  │ │ scrape   │
        └─────────┘ └────────┘ └──────┘ └───────────┘ └──────────┘
```

**Packages**

| Package | Responsibility |
|---|---|
| `@pc-scout/core` | Zero-I/O domain: types, taxonomy, facet schema, spec parsers, money/FX, post-filters, dedupe, ranking. Pure functions, unit-testable. |
| `@pc-scout/providers` | All I/O: HTTP runtime (rate limit, retry, breaker, cache, robots), transport base classes, the provider catalog, registry. |
| `@pc-scout/engine` | Orchestration: fan-out, budgets, incremental merge, event stream. |
| `apps/server` | Fastify. SSE transport, REST metadata, credential loading, `doctor` CLI. |
| `apps/web` | The UI. |

---

## 2. Provider access strategy — the access ladder

**Rule: always climb to the highest rung a provider offers.** Scraping HTML is
the last resort, not the default. Each catalog entry declares its rung, and
`scout doctor` re-verifies rungs on a schedule.

| Rung | Transport | Why it wins | Example |
|---|---|---|---|
| **T0 — Bulk / warehouse** | Scheduled dump ingest (JSONL/CSV/gzip feeds, S3 drops) | Poll once, serve thousands of queries locally. Zero per-query cost, no rate limit, full corpus. | eBay Feed API hourly item feeds; Best Buy bulk product archives; Backblaze-hosted vendor catalogs |
| **T1 — Official public API** | REST/GraphQL, documented, keyed or open | Stable contract, structured facets, legal clarity, generous limits | eBay Browse, Best Buy Products, MercadoLibre, Reddit, Allegro, TradeMe, Woot, AliExpress Open Platform |
| **T2 — Backend / internal JSON** | The same JSON endpoint the site's own SPA calls | Structured data, full fidelity, no HTML parsing — usually the *easiest* high-volume path when no T1 exists | Leboncoin finder API, Wallapop, Subito, Kleinanzeigen, OfferUp GraphQL, ShopGoodwill, Newegg `/api/…` |
| **T3 — Search-index passthrough** | Query the site's hosted search index directly with its public app credentials | Provider *gives* the browser the key; full facets + typo tolerance for free | Algolia-backed (Back Market, boutique builders), Typesense, Elastic proxies |
| **T4 — Storefront platform API** | Generic per-platform endpoint | **Force multiplier:** one adapter → N stores. Public by design. | Shopify `/products.json`, WooCommerce Store API `/wp-json/wc/store/v1/products`, BigCommerce Storefront, Magento `/rest/V1` |
| **T5 — Syndication feed** | RSS / Atom / JSON Feed / sitemap | Cheap, stable, cache-friendly, explicitly published for machines | Craigslist `?format=rss`, OzBargain, HotUKDeals, Slickdeals, deal-blog feeds |
| **T6 — Structured markup** | JSON-LD `Product`/`Offer`, microdata, OpenGraph in the HTML | Schema.org is a *contract*; survives redesigns that break CSS selectors | Most retail PDPs |
| **T7 — HTML scrape** | CSS/XPath extraction | Last resort. Brittle, expensive, needs selector versioning | Small regional shops |
| **T8 — Headless browser** | Playwright, JS-rendered pages only | Slowest and heaviest; opt-in per provider, capped pool | JS-only SPAs with no reachable backend |

**Discovery protocol for adding any new provider** (`docs/PROVIDERS.md` records
the outcome per provider):

1. Is there a documented API or affiliate/partner program? → T1
2. Is there a bulk feed / data dump / partner S3? → T0 (preferred over T1)
3. Open the site, DevTools → Network → XHR/Fetch, run a search. Does the SPA
   call a JSON endpoint? → T2. Capture required headers, auth style, pagination.
4. `view-source` → is there `algolia`/`typesense`/`meilisearch` app id + search
   key in the bundle? → T3
5. Does `/products.json`, `/wp-json/wc/store/v1/products`, `/api/catalog` or
   `/graphql` respond? → T4
6. `/robots.txt`, `/sitemap.xml`, `?format=rss`, `/feed` → T5
7. Does a PDP embed `application/ld+json` with `@type: Product`? → T6
8. Only now, selectors. → T7 / T8

### 2.1 Conduct rules (non-negotiable, enforced in the runtime)

These are implemented in `@pc-scout/providers/runtime`, not left to adapter
authors' discretion:

- Per-host **token-bucket rate limiting**, default 1 req/s, configurable up.
- Honour `robots.txt` for T5–T8 transports (`RobotsPolicy`: `enforce` default,
  `ignore` requires explicit per-provider operator opt-in and is logged).
- Honour `Retry-After`, `429`, `503`; exponential backoff + jitter; circuit
  breaker opens after N consecutive failures and cools down.
- Identifiable User-Agent with contact URL by default.
- Response cache with per-provider TTL — never re-fetch the same page twice in
  a session.
- Credentials only from env/config, never committed. Providers without
  credentials report `needs_credentials` and are skipped, not failed.
- No CAPTCHA solving, no auth-wall circumvention, no logged-in-only scraping.
  Providers that require it are marked `restricted` and ship disabled with a
  documented reason.

### 2.2 Free-first policy (default posture)

**PC Scout ships free.** Every provider carries a `cost` tier, and the default
registry enables only the free ones. A paid source is never a dependency — it
is an optional upgrade the operator opts into.

| Cost tier | Meaning | Default |
|---|---|---|
| `free_open` | No account, no key, no quota worth counting. Public JSON, RSS, storefront APIs, search-index passthrough with the site's own public browser key. | **Enabled** |
| `free_key` | Free-forever API key or free OAuth app. No card, no billing tier. (eBay dev, Best Buy, Reddit app, Allegro, TradeMe, AliExpress affiliate, Walmart IO.) | **Enabled when the key is present**, `needs_credentials` otherwise — never fails the search |
| `free_quota` | Free tier with a real ceiling (e.g. N calls/day). Used as a *supplement*, rate-limited to stay inside the free allowance, and marked in the UI. | Enabled, throttled to free limits |
| `paid` | Requires money (SerpAPI, Oxylabs, Bright Data, Keepa, PA-API at scale, commercial scraping proxies). | **Disabled by default**, clearly labelled, operator opt-in only |

Consequences that shape the catalog:

- The **backbone of coverage is `free_open`** — T2 backend JSON, T4 storefront
  platform endpoints, T5 RSS. These need nothing from the user and are where
  the "hundreds of providers" number actually comes from.
- **Storefront multipliers are the cheapest reach per line of code.** One
  Shopify adapter × 40 stores = 40 providers, all free, all structured, zero
  credentials. Same for WooCommerce Store API, BigCommerce, Algolia-backed
  shops. Adding a store is a one-line catalog entry, not a new adapter.
- **Craigslist RSS × N cities**, **Reddit JSON × N subreddits**, and the
  regional classifieds' own backend JSON give enormous free used/broken-PC
  coverage — exactly the long tail that paid aggregators don't index well.
- No paid proxy pool, no paid CAPTCHA service, no paid SERP API in the default
  path. If a provider *only* works through one of those, it ships disabled with
  a note saying so.
- A search with **zero credentials configured still returns thousands of
  listings from dozens of sources.** That is the acceptance bar for v1.


---

## 3. Unified data model

Every provider's output converges on one shape. This is the whole ballgame.

### 3.1 `Listing`

```ts
interface Listing {
  id: string;                  // "ebay:v1|3061…|0"  — stable, provider-scoped
  provider: ProviderRef;       // id, name, tier, region, favicon
  kind: 'pc' | 'part';
  url: string;                 // canonical, affiliate-tagged if configured
  title: string;               // raw provider title
  cleanTitle: string;          // stopword/emoji/spam stripped, for matching
  description?: string;
  images: Image[];             // upgraded to the largest known variant
  price: Money;                // always populated; converted copy in priceConverted
  originalPrice?: Money;       // for discount %
  shipping: Shipping;
  totalPrice?: Money;          // price + shipping, the number that matters
  condition: Condition;        // canonical ladder (§4)
  conditionRaw?: string;       // what the provider actually said
  quantity?: number;
  listingType: 'fixed' | 'auction' | 'best_offer' | 'classified' | 'want_to_sell';
  auction?: { bids: number; endsAt: string; reserveMet?: boolean };
  seller: Seller;
  location?: Location;         // country, region, city, postal, lat/lng
  postedAt?: string;           // ISO
  updatedAt?: string;
  specs: PcSpecs | PartSpecs;  // parsed, structured, confidence-scored (§5)
  category?: PartCategory;     // for kind='part'
  systemType?: SystemType;     // for kind='pc'
  flags: ListingFlag[];        // 'bundle' | 'lot' | 'parts_only' | 'shill_risk' …
  score: Score;                // relevance, value, trust (§8)
  group?: string;              // dedupe cluster id (§7)
  raw?: unknown;               // provider payload, kept when PC_SCOUT_KEEP_RAW=1
}
```

### 3.2 Supporting shapes

```ts
type Money = { amount: number; currency: string };   // minor-unit-safe number
type Image = { url: string; width?: number; height?: number; thumb?: string };

type Shipping = {
  cost?: Money; free: boolean; localPickupOnly?: boolean;
  etaDays?: [number, number]; shipsTo?: string[]; expedited?: boolean;
};

type Seller = {
  name?: string; url?: string;
  type: 'private' | 'business' | 'retailer' | 'refurbisher' | 'marketplace' | 'unknown';
  rating?: number;          // 0..1 normalized across every provider's own scale
  ratingCount?: number;
  topRated?: boolean;
};

type Score = {
  relevance: number;   // 0..1, query match
  value: number;       // 0..1, price vs. comparable listings for same specs
  trust: number;       // 0..1, seller + provider + listing-quality signal
  composite: number;
};
```

### 3.3 Confidence

Parsed specs are never presented as fact. Every extracted field carries
provenance:

```ts
type Parsed<T> = { value: T; confidence: number; source: 'structured' | 'title' | 'description' | 'inferred' };
```

`structured` (provider gave us the field) > `title` > `description` >
`inferred` (e.g. "it's a Dell OptiPlex 7050 therefore LGA1151"). The UI dims
low-confidence specs and filters can be set to `strict` (structured only) or
`loose` (accept inferred).

---

## 4. Condition ladder

One ordered enum, because "refurbished" means six different things across
providers:

`new` → `new_other` (open box) → `refurb_manufacturer` → `refurb_seller` →
`used_like_new` → `used_good` → `used_fair` → `for_parts`

Each provider ships a `conditionMap` from its own vocabulary (eBay's numeric
condition IDs, Goodwill's "Untested", Backmarket's "Stallone/Fair", German
"Generalüberholt", Spanish "Reacondicionado") onto the ladder, plus a text
fallback matcher for free-form classifieds. The user filters on the ladder,
including "broken / for parts" as a first-class, *searchable* state — it is a
primary use case, not an edge case.

---

## 5. Spec extraction — turning titles into data

A classified ad says:

> `Gaming PC i7-9700K RTX 2070 Super 32GB DDR4 1TB NVMe + 2TB HDD 750W Gold`

That must become:

```json
{ "cpu": { "brand": "Intel", "family": "Core i7", "model": "i7-9700K", "gen": 9,
           "cores": 8, "threads": 8, "socket": "LGA1151-2" },
  "gpu": { "brand": "NVIDIA", "model": "RTX 2070 SUPER", "vramGB": 8, "tier": 62 },
  "memory": { "totalGB": 32, "type": "DDR4" },
  "storage": [ { "capacityGB": 1000, "type": "nvme" }, { "capacityGB": 2000, "type": "hdd" } ],
  "psu": { "watts": 750, "efficiency": "80+ Gold" } }
```

**Pipeline** (`@pc-scout/core/parse`):

1. **Tokenize + fold** — unicode normalize, strip emoji/decorations, expand
   `⭐`-spam, normalize separators, lowercase with original preserved.
2. **Lexicon match** — curated tables for CPU families/models (Intel Core 2→14th
   gen + Ultra, Ryzen 1000→9000, Threadripper, Xeon, EPYC, Apple M-series),
   GPU models (GeForce 400→RTX 50, Radeon HD→RX 9000, Arc, Quadro/RTX A, Tesla,
   FirePro), each with canonical name, VRAM, launch year, TDP, perf tier.
3. **Regex extraction** with unit awareness — `32gb`, `32 gb`, `2x16gb`,
   `1tb`, `512 g`, `750w`, `ddr4-3600`, `cl16`, `1151`, `240mm`, `27"`, `165hz`.
4. **Disambiguation** — `32GB` next to a GPU token is VRAM; next to `DDR` it is
   system RAM; after a storage token it is capacity. Resolved by proximity
   scoring against the token's neighbours.
5. **Sanity clamps** — reject absurd values (`128GB VRAM` on a GTX 1060),
   cross-validate (a 2070 Super is always 8GB → override a bad parse).
6. **Inference pass** — CPU model → socket, generation, core count, iGPU;
   OEM model → form factor and PSU; GPU model → VRAM and length class.
7. **Confidence scoring** per field, as in §3.3.

The same pipeline runs over provider-supplied structured attributes first
(eBay item aspects, Shopify metafields, JSON-LD `additionalProperty`), so
structured data always beats text parsing.

---

## 6. Search fields

Two schemas, one engine. Fields are declared once in
`@pc-scout/core/facets` as a `FacetDefinition[]`; the UI renders from the
schema, providers declare which facets they can push server-side
(`nativeFacets`), and everything else is applied as a **post-filter** on the
normalized listing. This is what makes "search across everything with rich
filters" possible when most providers support almost no filters.

### 6.1 Common (both modes)

| Group | Fields |
|---|---|
| Query | `q`, `excludeTerms[]`, `exactPhrase`, `titleOnly` |
| Price | `priceMin`, `priceMax`, `currency`, `includeShippingInPrice`, `maxShipping`, `discountMinPct` |
| Condition | `conditions[]` (ladder), `conditionGroups[]` (new/refurb/used/broken) |
| Listing | `listingTypes[]` (fixed/auction/best-offer/classified), `endingWithinHours`, `listedWithinHours`, `hasImages`, `excludeBundles`, `excludeLots` |
| Seller | `sellerTypes[]`, `minSellerRating`, `minFeedbackCount`, `excludeSellers[]`, `topRatedOnly` |
| Location | `countries[]`, `shipsTo`, `postalCode` + `radiusKm`, `localPickupOnly`, `excludeCountries[]` |
| Providers | `includeProviders[]`, `excludeProviders[]`, `providerTiers[]`, `regions[]`, `maxProviders`, `budgetMs` |
| Output | `sort`, `limit`, `groupDuplicates`, `strictSpecs` |

`sort`: `relevance | price_asc | price_desc | total_price_asc | newest |
ending_soonest | best_value | distance | discount | seller_rating`

### 6.2 PC mode (fully assembled systems only)

| Group | Fields |
|---|---|
| System | `systemTypes[]` — desktop tower, SFF, mini PC / NUC, all-in-one, laptop, gaming laptop, mobile workstation, workstation, rack server, tower server, NAS, HTPC, thin client, barebones, Mac desktop, Mac laptop, retro |
| OEM | `brands[]` — Dell/Alienware, HP/Omen/Victus, Lenovo/Legion/ThinkStation, ASUS/ROG, Acer/Predator, MSI, Apple, Supermicro, Framework, iBUYPOWER, CyberPowerPC, NZXT BLD, Origin, Falcon NW, Maingear, Skytech, Corsair, plus `custom_build` |
| CPU | `cpuBrands[]`, `cpuFamilies[]`, `cpuGenMin/Max`, `cpuModel`, `coresMin`, `threadsMin`, `boostClockMin`, `socket[]` |
| GPU | `gpuBrands[]`, `gpuSeries[]`, `gpuModel`, `vramMinGB`, `vramMaxGB`, `allowIntegrated`, `gpuTierMin` (perf tier, for "at least a 3060") |
| Memory | `ramMinGB`, `ramMaxGB`, `ramTypes[]` (DDR3/4/5/LPDDR5), `ramSpeedMin`, `ecc` |
| Storage | `storageMinGB`, `storageMaxGB`, `requireSSD`, `requireNVMe`, `requireHDD`, `driveCountMin` |
| Power | `psuWattsMin/Max`, `psuEfficiency[]` |
| OS | `os[]` — Win 11/10, Linux, macOS, ChromeOS, FreeDOS/none |
| Display (laptop/AIO) | `screenSizeMin/Max`, `resolutionMin`, `refreshMin`, `panelTypes[]`, `touchscreen` |
| Includes | `includes[]` — monitor, keyboard+mouse, WiFi, Bluetooth, optical drive, OS licence, warranty |
| Faults (broken hunting) | `faultTypes[]` — no POST, no display, no power, water damage, missing parts, cracked screen, battery dead, bad GPU; `untestedOk` |

### 6.3 Parts mode

`category` selects one of ~30 categories; the facet schema swaps in that
category's fields. Common fields (§6.1) always apply.

| Category | Category-specific fields |
|---|---|
| CPU | brand, family, socket, cores, threads, base/boost GHz, TDP, iGPU, unlocked, generation, includes cooler, tray vs boxed |
| GPU | chipset, AIB brand, VRAM GB, memory type (GDDR5/6/6X/7/HBM), bus width, interface (PCIe 3/4/5 ×8/×16), length mm, slot width, TDP, power connectors (6/8/12VHPWR/12V-2×6), outputs, cooling (blower/axial/AIO/passive), workstation vs consumer vs mining |
| Motherboard | socket, chipset, form factor (E-ATX/ATX/mATX/ITX), memory type/slots/max GB, M.2 slot count, PCIe gen + slot layout, SATA ports, LAN speed, onboard WiFi, USB-C, rear IO, BIOS flashback |
| Memory | type, form factor (UDIMM/SODIMM/RDIMM/LRDIMM), kit layout (`2x16`), total GB, module GB, speed MT/s, CAS, voltage, ECC, registered, RGB, profile (XMP/EXPO) |
| Storage | media (NVMe/SATA SSD/HDD/SAS/Optane), interface + PCIe gen, form factor (M.2 2230/2280/22110, 2.5", 3.5", U.2/U.3, mSATA), capacity, NAND (TLC/QLC/MLC/SLC), DRAM cache, TBW, seq read/write, RPM, CMR/SMR, enterprise/datacenter, power-loss protection |
| PSU | wattage, efficiency (80+ White→Titanium), modularity, form factor (ATX/SFX/SFX-L/TFX/Flex/CRPS), ATX 3.x, 12V-2×6 count, PCIe 8-pin count, EPS count, fanless, warranty years |
| Case | form factors supported, chassis class (full/mid/mini/SFF/HTPC/rack U), max GPU mm, max cooler mm, max PSU mm, radiator support, 3.5"/2.5" bays, front IO, panel material, volume L, colour, RGB |
| CPU cooler | type (air/AIO/custom/passive), sockets supported, height mm, radiator size, TDP rating, fan count/size, noise dBA, RGB, LGA1700 contact frame |
| Case fan | size, thickness, RPM range, CFM, static pressure mmH₂O, noise, bearing, connector (3-pin/PWM/daisy/proprietary), RGB, pack count |
| Monitor | size, resolution, aspect, refresh Hz, panel (IPS/VA/TN/OLED/QD-OLED/mini-LED), response ms, sync (G-Sync/FreeSync tier), HDR tier, curvature R, ports, USB-C PD watts, VESA, ergonomics |
| Networking | class (NIC/WiFi card/router/switch/AP), speed (1G/2.5G/10G/25G), interface, chipset, PoE, ports |
| Laptop parts | part type (screen/battery/keyboard/palmrest/motherboard/hinge/fan), compatible models, panel spec, battery Wh |
| Server | HBA/RAID (mode, ports, SAS gen, IT-flashed), backplane, rail kits, SFP+ transceivers, rack U, redundant PSU |
| Prebuilt-adjacent | OS licences, thermal paste/pads, UPS (VA/W, topology), KVM, capture cards, sound cards, optical drives, riser/adapters, cables |
| Peripherals | keyboard (switch, layout, size, hotswap, wireless), mouse (sensor, weight, DPI, wireless), headset, mic, webcam, controller, chair/desk (excluded by default) |

### 6.4 Facet pushdown

```
query ──► for each provider:
            nativeParams = provider.mapQuery(query)     // what it can filter server-side
            residual     = query - nativeParams          // what it can't
          fetch(nativeParams)
          normalize()
          postFilter(residual)                           // core/filter, uniform
```

A provider that supports nothing but a keyword still participates fully — it
just does more work locally. `mapQuery` returning `null` means "this provider
cannot serve this query at all" (e.g. a GPU-only shop asked for a laptop
screen) and it is skipped with reason `not_applicable` rather than burning
budget.

---

## 7. Dedupe and cross-provider merge

Three passes, cheapest first:

1. **Identity** — `provider + externalId`. Catches pagination overlap.
2. **Strong signals** — exact match on MPN/UPC/EAN/GTIN/ASIN when present, or
   image perceptual-hash prefix match, or exact URL after canonicalization
   (strips affiliate/UTM params).
3. **Fuzzy cluster** — union-find over a blocking key of
   `(kind, normalized model tokens, price bucket ±7%)`, scored by
   Jaccard on title shingles + spec agreement + seller match. Above threshold →
   same cluster.

A cluster renders as **one row** with the best listing as the primary and a
`sources[]` strip showing every provider + price, so the user sees "same
machine, £40 cheaper on the other site" instead of four near-identical rows.
`groupDuplicates: false` turns this off.

---

## 8. Ranking

`composite = w_r·relevance + w_v·value + w_t·trust`, weights per sort mode.

- **relevance** — BM25-ish over title/specs against the query, boosted by
  structured spec agreement with the requested facets.
- **value** — z-score of `totalPrice` against the in-session cohort of listings
  sharing the same spec signature (same GPU model + CPU family + RAM bucket).
  This is what surfaces the underpriced listing, and it works *because* we
  aggregate: 300 comparable listings in one session is a real price
  distribution. Feeds "Best value" sort and the `-32% vs. median` badge.
- **trust** — seller rating × volume, provider tier, listing completeness
  (images, description length, spec density), penalties for known scam patterns
  (stock photo + far-below-median price + new seller).

---

## 9. Streaming protocol

`POST /api/search` → `{ searchId }`, then `GET /api/search/:id/stream` (SSE).
One socket, typed events:

```ts
type SearchEvent =
  | { type: 'search.started';   searchId; query; providers: ProviderPlan[]; startedAt }
  | { type: 'provider.status';  providerId; state; phase?; fetched?; kept?; pages?; elapsedMs; error? }
  | { type: 'results.batch';    providerId; listings: Listing[]; cursor? }
  | { type: 'results.merged';   groups: ListingGroup[]; replaced: string[] }
  | { type: 'facets.updated';   counts: Record<string, Record<string, number>> }
  | { type: 'search.progress';  done; total; totalFetched; totalKept; deduped; elapsedMs }
  | { type: 'search.completed'; stats: SearchStats }
  | { type: 'search.error';     message; fatal: boolean };
```

Provider states: `queued → fetching → parsing → done`, or terminal
`error | timeout | rate_limited | needs_credentials | not_applicable |
circuit_open | skipped`.

**Budgets.** The search carries a wall-clock budget (default 25s, user
adjustable). Providers are scheduled in tier order — T0/T1 first because they
return fastest and cleanest — with a concurrency cap per host and globally.
A provider exceeding its slice is cancelled via `AbortSignal`, reports
`timeout`, and whatever it already delivered is kept. **The search never blocks
on its slowest member.**

Late arrivals are fine: results stream in, merge into existing clusters, and
the table re-sorts without losing the user's scroll position or selection.

---

## 10. UI

```
┌───────────────────────────────────────────────────────────────────────────┐
│  PC Scout            [ Search ]  [ Benchmarks (v2) ]           ⚙ settings │
├──────────────────┬────────────────────────────────────────────────────────┤
│ ┌──────────────┐ │  ┌──────────────────────────────────────────────────┐  │
│ │ PCs │ Parts  │ │  │ 1,284 listings · 37/48 sources · 4.2s   ▓▓▓▓▓░░░ │  │
│ └──────────────┘ │  │ eBay ✓312  CL ✓88  Goodwill ⟳  Newegg ✓41  …     │  │
│                  │  └──────────────────────────────────────────────────┘  │
│ 🔍 query         │  [ Grid | List ]  sort: Best value ▾   group dupes ✓   │
│ ─────────────    │  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐          │
│ Condition        │  │ [img]  │ │ [img]  │ │ [img]  │ │ [img]  │          │
│  ☑ New ☑ Refurb  │  │ title  │ │ title  │ │ title  │ │ title  │          │
│  ☑ Used ☑ Broken │  │ £420   │ │ £680   │ │ £299   │ │ £1,150 │          │
│ Price  [__]–[__] │  │ -32% ▼ │ │ 3 srcs │ │ auction│ │ refurb │          │
│ System type      │  └────────┘ └────────┘ └────────┘ └────────┘          │
│ CPU / GPU / RAM  │  … infinite scroll, live insert                       │
│ Storage / PSU    │                                                        │
│ Seller / Location│                                                        │
│ Providers (48)   │                                                        │
│ [ SEARCH ]       │                                                        │
└──────────────────┴────────────────────────────────────────────────────────┘
```

- **Left panel** — mode switch (PCs/Parts), then collapsible facet groups
  rendered from the schema. Parts mode swaps the category-specific block when
  `category` changes. Active filters show as removable chips at the top.
- **Status rail** — one chip per provider, live: spinner → count → ✓/✗, with
  latency and error reason on hover. The user watches the fan-out happen.
  Sources that need credentials are visibly marked, with a link to configure.
- **Results** — grid (image-led cards) or list (dense table: thumb, title,
  specs, condition, price, +shipping, seller, source, age). Toggle persists.
  Clustered rows show a source strip. Hover reveals parsed specs with
  confidence dimming. Click → detail drawer with all sources, price history
  within session, and the outbound link.
- **Live insert** — new results animate in without reflow jank; the list
  re-ranks on a debounce, never mid-scroll.

---

## 11. Failure behaviour

| Failure | Behaviour |
|---|---|
| Provider 429 | Backoff + jitter, retry within budget, then `rate_limited`; bucket refill rate halves for the session |
| Provider 5xx / network | 2 retries, then `error` with reason; breaker counts it |
| Breaker open | Skipped for cooldown; UI shows `circuit_open` |
| Selector drift (T6/T7) | Parse yields 0 of N expected fields → `parse_drift` warning, listing dropped, provider flagged in `doctor` |
| No credentials | `needs_credentials`, skipped, surfaced in UI with a settings link |
| Slow provider | Cancelled at budget, partial results kept |
| **All** providers fail | Search still completes with `search.completed` and an explicit empty state naming what failed and why |

Nothing in the fan-out can take the search down. Every provider is isolated.

---

## 12. Offline / demo mode

The provider network is unreachable in some environments (locked-down CI, this
build sandbox). `PC_SCOUT_MODE=fixtures` swaps the HTTP runtime for a
deterministic fixture generator that produces realistic listings across a
simulated 40+ providers with lifelike latency, failures, rate limits and
duplicates. The entire pipeline — normalization, spec parsing, dedupe,
ranking, streaming, UI — runs identically. Used for tests, demos, and UI work.

---

## 13. v2 hooks (not built now)

`specs.perfIndex`, `Score.value` cohorts, and the spec signature key are
designed so Benchmarks can attach: benchmark DB keyed by the same normalized
CPU/GPU model ids the parser emits, enabling "£ per frame" sorting and
"this listing is 18% faster than your current rig" without touching the search
schema.
