import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../database.js';

/** The watermark separates new, already counted writes from the historical
 * interval. Deletions in the unscanned interval require no adjustment. */
export function rebuildBatch(db:DatabaseSync, limit = 5000, restart = false, now = Date.now()) {
  if (!Number.isInteger(limit) || limit<1 || limit>10000) throw Error('Batch limit must be 1 to 10000');
  return transaction(db,()=>{
    if (restart) db.exec(`DELETE FROM trend_hours;
      UPDATE trend_progress SET through_id=0,target_id=(SELECT coalesce(max(id),0) FROM observations),
        scanned=0,rebuilt_ms=NULL WHERE id=1`);
    const state = db.prepare('SELECT * FROM trend_progress WHERE id=1').get()!;
    const target=Number(state.target_id);
    let last=Number(state.through_id), scanned=0;
    const add=db.prepare(`INSERT INTO trend_hours VALUES(?,?,?,1)
      ON CONFLICT(hour,axis,origin) DO UPDATE SET n=n+1`);
    for (const row of db.prepare(`SELECT s.id,s.observed_ms,e.saved_ms, CASE
        WHEN e.origin IS NULL THEN iif(s.run_id GLOB 'import:*','legacy_file','legacy')
        WHEN e.origin='file' THEN 'file' ELSE 'search' END source
      FROM observations s LEFT JOIN collection_events e USING(run_id)
      WHERE s.id>? AND s.id<=? ORDER BY s.id LIMIT ?`).iterate(last,target,limit)) {
      if (Number(row.observed_ms)>=0) add.run(Math.floor(Number(row.observed_ms)/3600000),'observed',row.source!);
      if (row.saved_ms!=null) add.run(Math.floor(Number(row.saved_ms)/3600000),'saved',row.source!);
      scanned++;
      last=Number(row.id);
    }
    if (scanned<limit) last=target;
    if (restart || state.through_id!==target) {
      db.prepare('UPDATE trend_progress SET through_id=?,scanned=scanned+?,rebuilt_ms=? WHERE id=1')
        .run(last,scanned,last===target ? now : null);
    }
    return {scanned,complete:last===target,throughId:last,target};
  });
}
