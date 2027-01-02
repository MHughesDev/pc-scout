import { validFx } from '../cost.js';

export type Rate = {
  from: 'EUR';
  to: string;
  day: string;
  availableMs: number;
  rate: string;
  edition: string;
};

function requireRate(ok: unknown): asserts ok {
  if (!ok) throw RangeError('Unverified reference-rate evidence');
}

export function calendar(day: string) {
  const t = Date.parse(day + 'T00:00:00Z');
  requireRate(Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day);
  return t;
}
export function stage(rows: readonly Rate[]) {
  requireRate(rows.length > 0 && rows.length <= 100000);
  const entries = new Map<string, Rate[]>();
  const editions = new Map<string, number>();
  let duplicates = 0, revisions = 0;
  for (const row of rows.slice().sort((a, b) => a.availableMs - b.availableMs)) {
    const effective = calendar(row.day);
    requireRate(row.from === 'EUR' && row.availableMs >= effective &&
      typeof row.edition === 'string' && /^[a-zA-Z0-9._-]{1,96}$/.test(row.edition) &&
      validFx({ ...row, source: row.edition, asOf: row.availableMs }));
    const clock = editions.get(row.edition);
    requireRate(clock === undefined || clock === row.availableMs);
    editions.set(row.edition, row.availableMs);
    const key = row.to + ':' + row.day;
    const history = entries.get(key) ?? [];
    const prior = history.at(-1);
    if (prior && row.availableMs === prior.availableMs) {
      requireRate(prior.rate === row.rate && prior.edition === row.edition);
      duplicates++; continue;
    }
    if (prior && prior.rate !== row.rate) revisions++;
    history.push({ ...row });
    entries.set(key, history);
  }
  return { rows: [...entries.values()].flat(), pairDays: entries.size, duplicates, revisions };
}

/** Accept only the pinned ECB XML dialect. No DTD, entities, embedded
 * references, arbitrary child elements or network resolution. */
export function parsePublication(xml: string, edition: string, availableMs: number) {
  const header = '<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" ' +
    'xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><gesmes:subject>Reference rates</gesmes:subject>' +
    '<gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender><Cube>';
  const footer = '</Cube></gesmes:Envelope>';
  requireRate(xml.length <= 2000000 && xml.startsWith(header) && xml.endsWith(footer));
  const rows: Rate[] = [];
  const days = new Set<string>();
  for (const line of xml.slice(header.length, -footer.length).split('\n')) {
    const day = /^<Cube time="(\d{4}-\d{2}-\d{2})">(.+)<\/Cube>$/.exec(line);
    requireRate(day && !days.has(day[1]!));
    days.add(day[1]!);
    const prices = day[2]!;
    const cell = /<Cube currency="([A-Z]{3})" rate="([0-9.]+)"\/>/gy;
    let i = 0;
    while (i < prices.length) {
      const found = cell.exec(prices);
      requireRate(found);
      rows.push({ from: 'EUR', to: found[1]!, day: day[1]!, rate: found[2]!, edition, availableMs });
      i = cell.lastIndex;
    }
  }
  const release = stage(rows);
  requireRate(release.duplicates === 0);
  return release;
}
