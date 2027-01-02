import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { defineProvider } from './define.js';
import { providerFetch, ProviderHttpError } from '../runtime/http.js';
import { askingTerms, postEvidence, postLocation } from './community-evidence.js';
import { publicTerm, validEndDay, type RawListing, type SearchContext } from '@pc-scout/core';
import { closedOrAmbiguous } from '../transports/asking-price.js';
export { askingPrice } from '../transports/asking-price.js';

/** Reddit hardware-swap communities. Titles carry [USA-CA] [H] item [W] payment flair. */
const HARDWARE_SUBS = [
  { id: 'r-hardwareswap', sub: 'hardwareswap', name: 'r/hardwareswap', region: 'US' },
  { id: 'r-hwswapuk', sub: 'hardwareswapUK', name: 'r/hardwareswapUK', region: 'GB' },
  { id: 'r-buildapcsales', sub: 'buildapcsales', name: 'r/buildapcsales', region: 'US' },
  { id: 'r-bapcsalescanada', sub: 'bapcsalescanada', name: 'r/bapcsalescanada', region: 'CA' },
  { id: 'r-hwswapeu', sub: 'hardwareswapEU', name: 'r/hardwareswapEU', region: '*' },
  { id: 'r-homelabsales', sub: 'homelabsales', name: 'r/homelabsales', region: 'US' },
  { id: 'r-mousemarket', sub: 'MouseMarket', name: 'r/MouseMarket', region: '*' },
  { id: 'r-monitorsales', sub: 'monitorsales', name: 'r/monitorsales', region: '*' },
  { id: 'r-avexchange', sub: 'AVexchange', name: 'r/AVexchange', region: '*' },
];

type Community = (typeof HARDWARE_SUBS)[number];
type Post = Record<string, unknown>;

const dealsCommunity = (s: Community) => /buildapcsales|bapcsalescanada/i.test(s.sub);
const cash = /\b(?:paypal|cash|venmo|zelle|money|bank transfer|local cash|etransfer)\b/i;

function communityListing(post: Post, community: Community): RawListing | undefined {
  const title = typeof post.title === 'string' ? post.title.trim() : '';
  const body = typeof post.selftext === 'string' ? post.selftext.trim() : '';
  if (title.length > 512 || body.length > 40_000) return rejectRow('parse_drift');
  const text = title + '\n' + body;
  if (!publicTerm(title)) return rejectRow('parse_drift');
  if (/(?:^|\s)\/?u\/|\b(?:wt[tb]|trades?|trading|private messages?|direct messages?)\b/i.test(text) ||
      /\b(?:wt[tb]|trades?|trading)\b/i.test(String(post.link_flair_text ?? ''))) return rejectRow('not_offer');
  if (post.removed_by_category || post.stickied || post.archived || post.locked || post.author === '[deleted]'
    || closedOrAmbiguous.test(text) || /\b(?:no longer available|unavailable|on hold|reserved|withdrawn|price drop from)\b/i.test(text)
    || closedOrAmbiguous.test(String(post.link_flair_text ?? '')) || /^\[(deleted|removed)\]$/i.test(body)) return rejectRow('not_offer');
  if (typeof post.id !== 'string' || !/^[a-z\d]{1,20}$/.test(post.id)) return rejectRow('missing_id');
  const path = '/r/' + community.sub + '/comments/' + post.id + '/';
  if (typeof post.permalink !== 'string' || !post.permalink.toLowerCase().startsWith(path.toLowerCase())
    || post.subreddit != null && String(post.subreddit).toLowerCase() !== community.sub.toLowerCase()) return rejectRow('invalid_link');
  const deals = dealsCommunity(community);
  const have = title.match(/\[h\]\s*(.+?)\s*\[w\]\s*(.+)$/i);
  if (have) {
    // A buyer offering cash in exchange for a GPU is not a GPU seller.
    if (cash.test(have[1]!) || !/[a-z]/i.test(have[1]!)) return rejectRow('not_offer');
    if (!cash.test(have[2]!) && !/[$£€]|\b(?:usd|cad|gbp|eur|aud)\b/i.test(have[2]!)) return rejectRow('not_offer');
  } else if (/\[w\]/i.test(title) || (!deals && !/\[(fs|wts)\]|\bfor sale\b/i.test(title))) return rejectRow('not_offer');
  const location = deals ? undefined : postLocation(title);
  const unknownTag = !deals && !location && /^(?:\[(?:FS|WTS)\]\s*)?\[(?!FS\]|WTS\])[a-z]{2,3}(?:[- ][a-z]{2,3})?\]/i.test(title);
  const terms = askingTerms(text, location?.country ?? (unknownTag ? '*' : community.region));
  if (!terms) return rejectRow('missing_price');
  return {
    externalId: post.id, url: 'https://www.reddit.com' + path,
    title, listingType: deals ? 'fixed' : 'classified',
    ...terms, ...postEvidence(text), location,
    seller: { type: 'unknown' },
    availability: /^(?:still )?available$/i.test(String(post.link_flair_text ?? '').trim()) ? 'active' : undefined,
    postedAt: typeof post.created_utc === 'number' && post.created_utc > 0 ? post.created_utc : undefined,
  };
}

const rateLimit = { rps: 1, burst: 1 };
const approvalKey = (community: Community) => 'REDDIT_APPROVED_' + community.sub.toUpperCase();
let resetAt = 0;

function communityAccess(community: Community) {
  const agent = process.env.REDDIT_USER_AGENT?.trim();
  const token = process.env.REDDIT_OAUTH_TOKEN?.trim();
  // Require a dated operator attestation covering copies outside the current ledger.
  // Account-specific deadlines come from the grant, never from a default cache TTL.
  const grant = /^history-and-deletions-managed:backups-and-caches:(\d{4}-\d{2}-\d{2}):([1-9]\d{0,7})$/
    .exec(process.env[approvalKey(community)] ?? '');
  if (!grant || !validEndDay(grant[1]) || Date.now() >= Date.parse(grant[1]) + 86_400_000
    || !agent || !/^[\w.-]+:[\w.-]+:[\w.-]+ \(by \/u\/[\w-]+\)$/.test(agent)
    || !token || /\s/.test(token)) {
    return;
  }
  return { agent, token, until:Date.parse(grant[1]) + 86_400_000 };
}

async function fetchCommunity(ctx: SearchContext, community: Community): Promise<RawListing[]> {
  const access = communityAccess(community);
  if (!access) throw Object.assign(new Error('Community access not configured'), { code: 'needs_credentials' });
  const { agent, token } = access;

  const q = ctx.query.q?.trim() || (ctx.query.mode === 'part' && ctx.query.category?.replaceAll('_', ' ')) || 'computer';
  const params = new URLSearchParams({ raw_json: '1', q, restrict_sr: '1', sort: 'new', type: 'link' });
  const rows = new Map<string, RawListing>();
  const seen = new Set<string>();
  const deadline = ctx.now() + ctx.budgetMs;
  for (let page = 1; page <= 5 && rows.size < ctx.limit; page++) {
    params.set('limit', String(Math.min(ctx.limit - rows.size, 100)));
    const url = 'https://oauth.reddit.com/r/' + community.sub + '/search?' + params;
    try {
      ctx.signal.throwIfAborted();
      if (ctx.now() >= deadline) throw new DOMException('Page budget exhausted', 'AbortError');
      if (Date.now() < resetAt) throw new ProviderHttpError('Reddit quota exhausted', 429);
      const remaining = access.until - Date.now();
      if (remaining <= 0 || communityAccess(community)?.token !== token) throw Error('Expired community approval');
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.min(remaining, 2_147_483_647))]);
      const { text, headers } = await providerFetch(url, {
        providerId: community.id, ...rateLimit, signal, retries: 0, strictOrigin: true,
        headers: { Authorization: 'Bearer ' + token, 'User-Agent': agent, Accept: 'application/json' },
      });
      if (communityAccess(community)?.token !== token) throw Error('Community approval changed');
      if (headers.has('x-ratelimit-remaining') && Number(headers.get('x-ratelimit-remaining')) < 1) {
        const wait = Number(headers.get('x-ratelimit-reset'));
        resetAt = Date.now() + (Number.isFinite(wait) && wait > 0 ? wait : 600) * 1000;
      }
      let data;
      try { data = JSON.parse(text)?.data; }
      catch { invalidLayout('Invalid community JSON', 'parse_drift'); }
      if (!Array.isArray(data?.children)) invalidLayout('Invalid community listing response');
      for (const child of data.children) {
        if ((child?.kind !== undefined && child.kind !== 't3') || !child?.data || typeof child.data !== 'object') { rejectRow('unsupported_layout'); continue; }
        const row = communityListing(child.data, community);
        if (!row) continue;
        if (rows.has(row.externalId)) countQuality('duplicates');
        else if (rows.size >= ctx.limit) countQuality('capped');
        else rows.set(row.externalId, row);
      }
      ctx.progress?.({ pages: page, fetched: rows.size });
      const cursor = data.after;
      if (!cursor) break;
      if (typeof cursor !== 'string' || !/^t3_[a-z0-9]{1,20}$/.test(cursor)
        || seen.has(cursor) || page === 5 || rows.size >= ctx.limit) {
        ctx.progress?.({ phase: 'partial', pages: page });
        break;
      }
      seen.add(cursor);
      params.set('after', cursor);
    } catch (error) {
      if (error instanceof ProviderHttpError && error.status === 429 && Date.now() >= resetAt) resetAt = Date.now() + 600_000;
      if (!rows.size) throw error;
      ctx.progress?.({ phase: 'partial', pages: page - 1 });
      break;
    }
  }
  if (communityAccess(community)?.token !== token) throw Error('Expired community approval');
  return [...rows.values()];
}

export const communityProviders = HARDWARE_SUBS.map((s) =>
  defineProvider({
    definition: {
      id: s.id, name: s.name, tier: 'T1', cost: 'free_quota', category: 'community',
      listingTypes: [dealsCommunity(s) ? 'fixed' : 'classified'], unsupportedFilters: ['radiusKm', 'hasImages'],
      regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit,
      credentials: {
        configured: () => !!communityAccess(s),
        env: ['REDDIT_OAUTH_TOKEN', 'REDDIT_USER_AGENT', approvalKey(s)], free: true,
        howTo: 'Approved free OAuth access only. Requires community scope, permitted history, dated approval, deletion deadlines and backup/cache controls. See docs/CLASSIFIEDS.md.',
      },
      notes: 'English sale markers and explicit asking prices. Feed availability and post language unverified.',
    },
    fixtureCount: 20,
    fetch: (ctx) => fetchCommunity(ctx, s),
  }),
);
