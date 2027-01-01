import { retailProfiles } from '@pc-scout/providers';
import type { DatabaseSync } from 'node:sqlite';

// Request outcomes are per provider invocation. Old attempts do not acquire
// invented results. No URL, response body, seller name or search text here.
export const metricsSchema = `
  CREATE TABLE http_outcomes (
    run_id TEXT NOT NULL, provider TEXT NOT NULL,
    ok INTEGER NOT NULL CHECK(ok >= 0),
    PRIMARY KEY (run_id,provider),
    FOREIGN KEY (run_id,provider) REFERENCES provider_quality(run_id,provider) ON DELETE CASCADE
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE seller_scopes (
    offer_id INTEGER PRIMARY KEY REFERENCES offers(id) ON DELETE CASCADE,
    marketplace INTEGER NOT NULL CHECK(marketplace IN (0,1))
  ) STRICT;
  CREATE TABLE collection_events (
    run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    saved_ms INTEGER NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('schedule','search','file'))
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX events_saved ON collection_events(saved_ms, origin);
  CREATE TABLE daily_storage (
    utc_day INTEGER PRIMARY KEY,
    sampled_ms INTEGER NOT NULL,
    bytes INTEGER NOT NULL CHECK(bytes > 0)
  ) STRICT;
`;

export function metricsWriter(db: DatabaseSync) {
  const event = db.prepare('INSERT INTO collection_events VALUES(?,?,?)');
  const sample = db.prepare(`INSERT INTO daily_storage(utc_day,sampled_ms,bytes)
    SELECT ?, ?, page_count * page_size FROM pragma_page_count, pragma_page_size WHERE true
    ON CONFLICT(utc_day) DO UPDATE SET sampled_ms=excluded.sampled_ms, bytes=excluded.bytes
    WHERE excluded.sampled_ms >= daily_storage.sampled_ms`);
  return (run: string, origin: 'schedule' | 'search' | 'file', now = Date.now()) => {
    event.run(run, now, origin);
    sample.run(Math.floor(now / 86400000), now);
  };
}

// The licensed merchant adapter already namespaces a marketplace ID as
// encodeURIComponent(seller_id) + ':' + encodeURIComponent(item_id).
// Persist only the authority to group this existing ID, never another copy.
const retail = new Map(retailProfiles.map(p => [p.id, p]));
export function sellerWriter(db: DatabaseSync) {
  const mark = db.prepare('INSERT OR REPLACE INTO seller_scopes VALUES(?,?)');
  const clear = db.prepare('DELETE FROM seller_scopes WHERE offer_id=?');
  return (offer: number, provider: string, external: string, type: string, existing: boolean) => {
    const source = /^import-retail-(.+)-[a-z0-9_]{1,36}$/.exec(provider)?.[1] ?? provider;
    const profile = retail.get(source);
    if (!profile) return;
    if (!profile.marketplace && type === 'retailer') mark.run(offer, 0);
    else if (profile.marketplace && profile.routes.length === 1 && profile.routes[0] === 'merchant' &&
        type === 'marketplace' && /^[^:]+:[^:]+$/.test(external)) mark.run(offer, 1);
    else if (existing) clear.run(offer);
  };
}
