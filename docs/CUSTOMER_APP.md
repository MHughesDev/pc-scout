# PC Scout customer application

[Build plan](plan/DISTRIBUTION.md) · [Store release checklist](../research/distribution/STORES.md) · [All channels](../research/distribution/channels.csv) · [AWS](../ops/aws/README.md) · [Release decision](READINESS.md)

The [customer entry](../apps/web/customer/main.tsx) is one responsive React application. It runs as a website, as an installed progressive web app (PWA), and as bundled assets inside Capacitor on iOS and Android. The first preview demonstrates parts matching, order quantity, incomplete costs, bids, session bookmarks and a shareable parts request. All quotes are fictional. The public preview deliberately has no login, private offers, checkout, tracking or remote API. The current operator application is a separate, private tool.

## Build and inspect

Use Node 24 or later for the complete workflow and the pinned pnpm from package.json. From the repository root run the following.

```sh
pnpm install --frozen-lockfile
pnpm build:pwa
pnpm --filter @pc-scout/web preview:pwa
```

Open the printed local address. An install prompt depends on the browser and operating system. The Install app button falls back to instructions. Use the browser’s own installation menu on iPhone and iPad. No mobile store account is needed for direct browser use.

| Target | Command or artifact | What it verifies |
| --- | --- | --- |
| PWA | `pnpm build:pwa` → `apps/web/dist-customer/` | One web entry, manifest, touch icons and versioned worker. Deploy only this output on a dedicated approved HTTPS origin. |
| Android and iOS | `pnpm build:mobile` → `apps/web/native-preview/{android,ios}/` | Regenerate both projects from the same build and compare every copied web file byte for byte. No signing or store access. |
| Android | From the generated android folder use `bash ./gradlew --no-daemon -Pandroid.builder.sdkDownload=false :app:bundleRelease` with an existing compatible SDK and JDK 21 | Produces an unsigned preview at `app/build/outputs/bundle/release/app-release.aab`. An AAB is the Play upload format. It is not directly installable. |
| iOS | Open the generated `ios/App/App.xcodeproj` with Xcode 27+ or use the [workflow](../.github/workflows/mobile.yml) | Builds for generic iOS with signing off. A production archive still needs an approved identity, signing, entitlements and validation. |
| Operator | `pnpm dev` and `apps/web/dist/` | Local server, data and diagnostics for the operator. Never publish or package this output. |

The [Capacitor configuration](../apps/web/capacitor.config.json) uses the reserved example identifier `com.example.pcscout.preview` and local web assets. The generated directories are disposable. Keep durable changes in reviewed configuration, dependencies and build scripts. Use a clean checkout after a template change. Capacitor sync adjusts the native share plugin’s Swift package paths. The workspace uses clone-or-copy to prevent those edits from modifying the pnpm store. If upgrading an old hardlinked workspace, reinstall dependencies in a fresh checkout before generating projects. Never upload a preview or reserve an example identity. Never put private keys, provisioning profiles or billing material in Git. The [mobile CI job](../.github/workflows/mobile.yml) uses read-only repository permissions. It stores the unsigned Android proof for seven days. The iOS job checks the compiled binary and matching web entry. Read each run’s actual result before claiming success.

[Capacitor setup](https://capacitorjs.com/docs/getting-started/environment-setup) and [the sync workflow](https://capacitorjs.com/docs/basics/workflow) explain why the two native build tools remain necessary. These templates target Android API 37 with minimum API 26 and iOS 16+. Check actual OS, browser and WebView versions on real devices. Share uses [the system share sheet](https://capacitorjs.com/docs/apis/share) where supported and offers selectable text and a copy action. The payload contains the selected sample specifications and quantity. The user initiates sharing and chooses any recipient.

## Offline and privacy checks

```sh
pnpm verify
python3 apps/web/scripts/pwa-smoke.py
```

The second check requires Python Playwright and Chromium. Set `PC_SCOUT_CHROME` if Chromium is installed outside Playwright. It opens a temporary loopback server, checks five viewport widths from 320 to 1440 px, quantity pricing, a simulated share, bookmarks and offline navigation. Tests in [customer.test.ts](../apps/web/test/customer.test.ts) also check the worker request policy and sample math. Browser emulation cannot establish real iPhone or Android usability.

- The worker preloads only the anonymous build files in its generated allowlist. It makes no runtime cache writes. Requests with authorization, ranges, query strings, non-GET methods, other origins and unlisted routes pass through. Native apps use bundled assets and skip web worker registration.
- Keep the origin static and anonymous. Never vary index.html, assets or the manifest by cookie, user or entitlement. Serve index.html, manifest and sw.js with revalidation, hashed assets as immutable and sw.js with a JavaScript content type. Use a dedicated origin to keep the service worker away from the operator and auth routes. Keep previous assets available during rollout. Publish versioned assets before the new worker. Test upgrades, rollback and logout with multiple tabs.
- Require online subscription checks and no-store responses for customer data. Use consistent, verified account ownership for web checkout, StoreKit, Play Billing and MCP. Send the customer to the provider that owns their subscription for changes. Show account deletion independently of cancellation. Keep hardware and quote permissions distinct from a subscription.

## Before publication

PC-225 through PC-227 cover the shared build and unsigned packaging. PC-228 through PC-236 cover the outstanding commercial and channel steps. Run `node scripts/plan.mjs --stage=9` and `node scripts/plan.mjs --stage=10`. Follow [the evidence checklist](../research/distribution/STORES.md) for enrollment, real devices, privacy disclosures, account deletion, product setup, store reviews and approved links. One codebase still needs separate release versions, billing adapters and review records.

The original [marketing page](../ops/aws/site/index.html) is a separate static example. The PWA and this page each have a root entry. Keep them on separate origins if both are used. Neither the AWS template nor a successful build launches a service. The marketing catalog distinguishes publication paths, client setup, retention and ineligible placements. Keep any entry marked hold inactive pending a policy or fit change.
