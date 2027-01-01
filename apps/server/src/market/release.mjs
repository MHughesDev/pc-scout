export function weekOf(monday) {
  const day = 86_400_000;
  const thursday = new Date(monday + 3 * day);
  const year = thursday.getUTCFullYear();
  const number = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1)) / day + 1) / 7);
  return year + '-W' + String(number).padStart(2, '0');
}

// The same compiler builds the initial snapshot and all subsequent updates.
export function packWeek(documents, revision, asOf = Date.now()) {
  const categories = {
    cpu: 'cpu', hdd: 'hdd', ssd: 'ssd', psu: 'psu', rams: 'ram', ecc: 'ram',
    rtx: 'gpu', vga: 'gpu', motherboards: 'mobo', pccase: 'case',
  };
  const check = (ok, field) => { if (!ok) throw new Error('Invalid Pricify ' + field); };
  const text = (s, max = 256) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[\x00-\x1f]/.test(s);
  const money = v => v === null || (Number.isFinite(v) && v > 0 && v < 10_000_000 && Math.round(v * 100) / 100 === v);
  check(/^[a-f0-9]{40}$/.test(revision), 'source revision');
  const first = documents[0];
  const date = i => new Date(Date.parse(first.from) + i * 86400000).toISOString().slice(0, 10);
  check(first && /^\d{4}-\d\d-\d\d$/.test(first.from) && Number.isFinite(Date.parse(first.from)) &&
    new Date(first.from).getUTCDay() === 1 && date(0) === first.from && date(6) === first.to &&
    Date.parse(first.to) < asOf, 'week dates');
  check(first.week === weekOf(Date.parse(first.from)), 'ISO week');
  const eastern = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const stores = [], feeds = [], rows = new Map();
  let repeated = 0;
  for (const doc of documents.slice().sort((a,b) => a.site < b.site ? -1 : 1)) {
    const site = doc.site;
    check(doc.dataset === 'Pricify weekly PC hardware prices' && doc.license === 'CC BY 4.0' &&
      doc.attribution === 'Pricify (pricify.ai)' && doc.currency === 'USD' && doc.timezone === 'America/New_York' &&
      doc.week === first.week && doc.from === first.from && doc.to === first.to &&
      typeof doc.generated === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(doc.generated) &&
      Date.parse(doc.generated) <= asOf, 'release metadata');
    const fields = Object.fromEntries(eastern.formatToParts(Date.parse(doc.generated)).map(f => [f.type, f.value]));
    check([fields.year, fields.month, fields.day].join('-') > doc.to, 'unfinished week');
    check(/^[a-z]+\.live$/.test(site) && Object.hasOwn(categories, site.split('.')[0]) &&
      !feeds.some(f => f.site === site) && Array.isArray(doc.products) &&
      doc.products.length > 0 && doc.products.length <= 100, 'feed');
    const feed = feeds.push({ site, generated: doc.generated, count: doc.products.length }) - 1;
    const local = new Set();
    for (const p of doc.products) {
      const id = p.product_id;
      check(Number.isSafeInteger(id) && id > 0 && !local.has(id) && p.category === categories[site.split('.')[0]]
        && text(p.name) && text(p.maker) && (p.part_number === null || text(p.part_number, 128))
        && (p.upc === null || (typeof p.upc === 'string' && /^\d{8,14}$/.test(p.upc))), 'product ' + id);
      local.add(id);
      check(text(p.url, 512) && p.url.startsWith('https://' + site + '/') &&
        /^https:\/\/[a-z]+\.live\/[A-Za-z0-9._~\/-]+$/.test(p.url) && !p.url.includes('..'), 'link ' + id);
      check(Array.isArray(p.daily) && p.daily.length === 7 && (p.typical_price_end === null || (Number.isFinite(p.typical_price_end) && p.typical_price_end > 0 && p.typical_price_end < 10_000_000)), 'daily series ' + id);
      const days = p.daily.map((d, i) => {
        check(d.date === date(i) && money(d.low) && (d.low === null ? d.low_store === null : text(d.low_store, 100)) &&
          Number.isSafeInteger(d.retailers_in_stock) && d.retailers_in_stock >= 0 &&
          (d.low === null || d.retailers_in_stock > 0), 'observation ' + id);
        if (d.low === null) return [null, null, d.retailers_in_stock];
        if (!stores.includes(d.low_store)) stores.push(d.low_store);
        return [Math.round(d.low * 100), stores.indexOf(d.low_store), d.retailers_in_stock];
      });
      check(money(p.prev_week_close), 'prior close ' + id);
      const previous = p.prev_week_close === null ? null : Math.round(p.prev_week_close * 100);
      check(p.week_close === p.daily[6].low, 'closing price ' + id);
      const prev = rows.get(id);
      if (prev) {
        check(prev[1] === p.category && prev[3] === p.maker && prev[4] === p.part_number && prev[5] === p.upc &&
          prev[10] === previous && JSON.stringify(prev[9]) === JSON.stringify(days), 'conflicting product ' + id);
        repeated++;
        continue;
      }
      rows.set(id, [id, p.category, p.name, p.maker, p.part_number, p.upc, feed, p.url,
        p.typical_price_end, days, previous]);
    }
  }
  return { version: 2, credit: 'Pricify (pricify.ai)', license: 'CC BY 4.0', revision, week: first.week,
    from: first.from, to: first.to, feeds, stores, repeated, rows: [...rows.values()] };
}

export function serializeWeek(week) {
  const { rows, ...header } = week;
  return JSON.stringify(header).slice(0, -1) + ',"rows":[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + ']}\n';
}
