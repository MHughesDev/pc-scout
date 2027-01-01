// GovAuctions, U.S. Government (GSA) Surplus Auction Dataset, CC BY 4.0.
// Derivative. Filters, shortens and classifies historical bid records. See docs/PUBLIC_AUCTIONS.md.
export const repository = 'benswork-space/us-government-surplus-dataset';
export const csvFile = 'us-gsa-surplus-auctions.csv';
export const columns = 'id,title,category,condition,seller_type,state,city,zip,currency,starting_bid,current_or_final_bid,bid_count,buyer_premium_pct,sold,ended_at,source_url';
const limit = 100_000;

function check(condition, reason) {
  if (!condition) throw new Error('Unrecognized GSA archive. ' + reason);
}

function validDay(value) {
  return typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

// A sequential reader keeps quoted commas and embedded newlines intact.
// Refuse malformed quoting or an unexpected field count instead of shifting bid columns.
function* records(text) {
  let record = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      check(c !== undefined, 'Unclosed string');
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { closed = true; quoted = false; }
      } else cell += c;
    } else if (c === ',' || c === '\n' || c === '\r' || c === undefined) {
      if (c === undefined && !cell && !closed && !record.length) break;
      record.push(cell);
      cell = '';
      closed = false;
      check(record.length <= 16, 'Extra columns');
      if (c === ',') continue;
      if (c === '\r' && text[i + 1] === '\n') i++;
      check(record.length === 16, 'Column count');
      yield record;
      record = [];
    } else {
      check(!closed, 'Text after quote');
      if (c === '"') {
        check(!cell.length, 'Unexpected quote');
        quoted = true;
      } else cell += c;
    }
    check(cell.length <= 4096, 'Oversized field');
  }
}

function classify(title) {
  if (/\b(?:bags?|cases?|locks?|lockers?|stands?|mounts?|carts?|mounting|tables?|sleeves?|batter(?:ies|y)|racks?|brackets?|adapt[eo]rs?|platforms?|phones?|shredding|room|food|catering|missions?|handheld|beckman|carrying|projection|furniture|beds?|bagpacks?|pens?|scanners?|printers?|holders?|straps?|hutches|hutch|lamp|desk[s]?|drawers?|docking|cables?|chargers?|charging|medical|vital|monitors?-recorder|shredders?|projectors?)\b/i.test(title)) return;
  const laptop = /\b(?:laptops?|macbooks?|chromebooks?|thinkpads?|probooks?|elitebooks?)\b/i.test(title);
  const desktop = /\b(?:desktops?|optiplex|elitedesks?|prodesks?|imacs?|mac mini|mac pro|mini pcs?|tower computers?|computer towers?|thin clients?)\b/i.test(title);
  const server = /\b(?:servers?|poweredge|proliant)\b/i.test(title);
  if (Number(laptop) + Number(desktop) + Number(server) > 1) return 'Mixed';
  if (laptop) return 'Laptops';
  if (server) return 'Servers';
  if (/\b(?:desktop|computer|dell|viewsonic|acer|asus|lg|hp|lenovo|samsung|apple|lcd|nec|eizo)\b.*\bmonitors?\b/i.test(title)) return 'Monitors';
  if (desktop) return 'Desktops';
  if (/\b(?:graphics cards?|video cards?|motherboards?|solid state drives?|ssds?|hard drives?|ddr[345]|gpus?)\b/i.test(title)) return 'Components';
  if (/\b(?:ethernet|network|cisco)\b.*\b(?:switch(?:es)?|routers?)\b/i.test(title)) return 'Networking';
  if (/\bcomputers\b|\b(?:hp|dell|lenovo|acer|asus)\b.*\bcomputer\b/i.test(title)) return 'Other PCs';
}

export function buildArchive(csv, manifest, license, revision, today = new Date().toISOString().slice(0, 10)) {
  check(/^[a-f0-9]{40}$/.test(revision), 'Use a full commit ID');
  check(manifest?.schemaVersion === '1.0' && manifest.coverage?.source === 'gsa' &&
    manifest.coverage.country === 'US' && manifest.publisher === 'GovAuctions (https://govauctions.app)' &&
    manifest.columns?.join(',') === columns, 'Schema or publisher changed');
  check(manifest.license === 'CC-BY-4.0' && license.includes('CC BY 4.0') &&
    license.includes('https://creativecommons.org/licenses/by/4.0/') && license.includes('GovAuctions'),
    'Review license before use');
  const generated = manifest.generatedAt;
  check(validDay(generated) && validDay(today) && generated <= today, 'Publication date');
  check(Number.isSafeInteger(manifest.rowCount) && manifest.rowCount > 0 && manifest.rowCount <= limit, 'Archive size');
  check(typeof csv === 'string' && csv.length <= 24_000_000, 'CSV size');

  const data = records(csv.replace(/^\uFEFF/, ''));
  check(data.next().value?.join(',') === columns, 'Headers');
  const seen = new Set();
  const pages = new Set();
  const excluded = { other: 0, noBid: 0, date: 0, invalid: 0 };
  const lots = [];
  for (const [id, rawTitle, , , seller, state, , , currency, , bid, bids, , , ended, link] of data) {
    check(seen.size < limit && /^gsa-[A-Za-z0-9-]{1,100}$/.test(id) && !seen.has(id), 'Duplicate or missing ID');
    seen.add(id);
    const title = rawTitle.trim().replace(/\s+/g, ' ');
    const group = classify(title);
    if (!group || seller !== 'federal') { excluded.other++; continue; }
    // A date without a closing time is historical only after the day has elapsed.
    if (!validDay(ended) || ended >= generated) { excluded.date++; continue; }
    // Never substitute a starting bid or interpret the publisher's inferred sold flag as a sale.
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(bid) || Number(bid) <= 0 || !/^[1-9]\d{0,6}$/.test(bids)) {
      excluded.noBid++;
      continue;
    }
    const page = /^https:\/\/www\.gsaauctions\.gov\/auctions\/preview\/([1-9]\d{0,11})$/.exec(link)?.[1];
    if (!page || currency !== 'USD' || !/^[A-Z]{2}$/.test(state) || title.length > 240 ||
        /[^\x20-\x7e]|[<>@]|https?:|\d{10}|^\s*[=+]/i.test(title)) {
      excluded.invalid++;
      continue;
    }
    check(!pages.has(page), 'Duplicate listing reference');
    pages.add(page);
    lots.push({ id, page, title, group, state, ended, usd: Number(bid), bids: Number(bids) });
  }
  check(seen.size === manifest.rowCount, 'Incomplete CSV');
  check(lots.length > 0 && lots.length <= 15_000, 'Unexpected selected count');
  lots.sort((a, b) => (a.ended === b.ended ? Number(a.page) - Number(b.page) : a.ended < b.ended ? 1 : -1));
  return {
    attribution: 'GovAuctions (https://govauctions.app) · U.S. Government (GSA) Surplus Auction Dataset · Filtered and categorized by PC Scout',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    revision, generated, sourceRows: seen.size, excluded, lots,
  };
}

export function serialize({ lots, ...summary }) {
  return JSON.stringify(summary, null, 2).slice(0, -2) + ',\n  "lots": [\n    ' +
    lots.map(row => JSON.stringify(row)).join(',\n    ') + '\n  ]\n}\n';
}

/** A cumulative publication may grow. An edit to a previously shipped bid,
 * including a changed ID or destination, needs an explicit evidence review. */
export function compareEditions(previous, candidate) {
  function index(edition) {
    check(validDay(edition?.generated) && /^[0-9a-f]{40}$/.test(edition.revision) &&
      Number.isSafeInteger(edition.sourceRows) && Array.isArray(edition.lots) &&
      edition.lots.length > 0 && edition.lots.length <= limit, 'Invalid edition');
    const excluded = ['other', 'noBid', 'date', 'invalid'].map(key => edition.excluded?.[key]);
    check(excluded.every(n => Number.isSafeInteger(n) && n >= 0) &&
      edition.lots.length + excluded.reduce((a, b) => a + b, 0) === edition.sourceRows, 'Unreconciled edition');
    const ids = new Map();
    const pages = new Set();
    for (const lot of edition.lots) {
      check(lot.id && lot.page && !ids.has(lot.id) && !pages.has(lot.page), 'Ambiguous lot identity');
      ids.set(lot.id, lot);
      pages.add(lot.page);
    }
    return ids;
  }
  const prior = index(previous);
  const next = index(candidate);
  const fields = ['page', 'title', 'group', 'state', 'ended', 'usd', 'bids'];
  let missing = 0, changed = 0, added = 0;
  for (const [id, old] of prior) {
    const row = next.get(id);
    if (!row) missing++;
    else if (fields.some(field => row[field] !== old[field])) changed++;
  }
  for (const id of next.keys()) if (!prior.has(id)) added++;
  const unchanged = prior.size - missing - changed;
  const replay = serialize(previous) === serialize(candidate);
  const canReplace = !replay && candidate.generated > previous.generated &&
    candidate.revision !== previous.revision && candidate.sourceRows >= previous.sourceRows &&
    !missing && !changed;
  return { added, unchanged, changed, missing, replay, canReplace };
}
