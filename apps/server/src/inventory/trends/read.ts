import type { DatabaseSync } from 'node:sqlite';
const hour = 3600000;
export type Range = '24h'|'30d'|'365d';
export function readTrends(db: DatabaseSync, range: Range, now = Date.now()) {
  const unit = range==='24h' ? hour : 24*hour;
  const count = range==='24h' ? 24 : range==='30d' ? 30 : 365;
  // Completed UTC periods only. An in-progress hour cannot be compared to
  // a complete hour, and source dates beyond the clock must stay invisible.
  const end = Math.floor(now/unit)*unit;
  const start = end-count*unit;
  const rows = Array.from({length:count},(_,i)=>({
    startMs:start+i*unit, products:0, importedProducts:0, observed:0, saved:0,
    fileObserved:0, fileSaved:0, legacy:0, legacyFile:0, writes:0,
  }));
  db.exec('BEGIN');
  try {
    const progress = db.prepare('SELECT * FROM trend_progress WHERE id=1').get()!;
    const complete = progress.through_id===progress.target_id;
    for (const row of db.prepare(`SELECT * FROM trend_hours WHERE hour>=? AND hour<?`).iterate(start/hour,end/hour)) {
      const r = rows[Math.floor((Number(row.hour)*hour-start)/unit)]!;
      const name = row.origin==='legacy'?'legacy':row.origin==='legacy_file'?'legacyFile':
        row.axis==='saved'?(row.origin==='file'?'fileSaved':'saved'):(row.origin==='file'?'fileObserved':'observed');
      r[name]+=Number(row.n);
    }
    for (const row of db.prepare(`SELECT CAST(recorded_ms/? AS INTEGER) bucket, imported, count(*) n FROM trend_products
      WHERE recorded_ms>=? AND recorded_ms<? GROUP BY 1,2`).iterate(unit,start,end)) {
      rows[Number(row.bucket)-start/unit]![row.imported?'importedProducts':'products']+=Number(row.n);
    }
    for (const row of db.prepare(`SELECT CAST(saved_ms/? AS INTEGER) bucket,count(*) n FROM collection_events
      WHERE saved_ms>=? AND saved_ms<? GROUP BY 1`).iterate(unit,start,end)) {
      rows[Number(row.bucket)-start/unit]!.writes=Number(row.n);
    }
    const unknown = db.prepare(`SELECT (SELECT count(*) FROM products) -
      (SELECT count(*) FROM trend_products WHERE recorded_ms IS NOT NULL) n`).get()!;
    const earliest = db.prepare('SELECT min(saved_ms) ms FROM collection_events').get()!;
    return {range,asOfMs:now,startMs:start,untilMs:end,complete,earliestReceiptMs:earliest.ms,
      lastRebuildMs:progress.rebuilt_ms,scanned:Number(progress.scanned),unknownProducts:Number(unknown.n),
      rows:complete?rows:[]};
  } finally {db.exec('ROLLBACK');}
}
