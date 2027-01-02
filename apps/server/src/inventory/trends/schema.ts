// Product first receipt belongs to the canonical record, not the observation
// serving as its current evidence. Never infer this time for pre-upgrade rows.
export const trendSchema = `
  CREATE TABLE trend_products (
    product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
    origin_observation INTEGER,
    recorded_ms INTEGER,
    imported INTEGER
  ) STRICT;
  CREATE INDEX trend_products_recorded ON trend_products(recorded_ms, imported);
  CREATE INDEX trend_products_pending ON trend_products(origin_observation) WHERE recorded_ms IS NULL;
  CREATE TRIGGER trend_new_product AFTER INSERT ON products BEGIN
    INSERT INTO trend_products(product_id,origin_observation) VALUES(NEW.id,NEW.created_from);
  END;
  CREATE TRIGGER trend_date_product AFTER INSERT ON collection_events BEGIN
    UPDATE trend_products SET origin_observation=NULL, recorded_ms=NEW.saved_ms, imported=(NEW.origin='file')
      WHERE recorded_ms IS NULL AND origin_observation IN (SELECT id FROM observations WHERE run_id=NEW.run_id);
  END;
  CREATE TABLE trend_hours (
    hour INTEGER NOT NULL,
    axis TEXT NOT NULL CHECK(axis IN ('observed','saved')),
    origin TEXT NOT NULL CHECK(origin IN ('search','file','legacy','legacy_file')),
    n INTEGER NOT NULL CHECK(n>=0),
    PRIMARY KEY(hour,axis,origin)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE trend_progress (
    id INTEGER PRIMARY KEY CHECK(id=1), through_id INTEGER NOT NULL, target_id INTEGER NOT NULL,
    rebuilt_ms INTEGER, scanned INTEGER NOT NULL
  ) STRICT;
  INSERT INTO trend_progress SELECT 1,0,coalesce(max(id),0),NULL,0 FROM observations;
  -- collection_events is appended exactly once in the same transaction as the run.
  -- Group by UTC hour before upsert, including late arrivals from the same run.
  CREATE TRIGGER trend_commit AFTER INSERT ON collection_events BEGIN
    INSERT INTO trend_hours
      SELECT observed_ms/3600000,'observed',iif(NEW.origin='file','file','search'),count(*)
      FROM observations WHERE run_id=NEW.run_id AND observed_ms>=0 GROUP BY 1
      ON CONFLICT(hour,axis,origin) DO UPDATE SET n=n+excluded.n;
    INSERT INTO trend_hours
      SELECT NEW.saved_ms/3600000,'saved',iif(NEW.origin='file','file','search'),count(*)
      FROM observations WHERE run_id=NEW.run_id HAVING count(*)>0
      ON CONFLICT(hour,axis,origin) DO UPDATE SET n=n+excluded.n;
  END;
  CREATE TRIGGER trend_remove BEFORE DELETE ON observations
    WHEN (SELECT OLD.id<=through_id OR OLD.id>target_id FROM trend_progress WHERE id=1)
  BEGIN
    UPDATE trend_hours SET n=n-1 WHERE OLD.observed_ms>=0 AND hour=OLD.observed_ms/3600000 AND axis='observed'
      AND origin=coalesce((SELECT iif(origin='file','file','search') FROM collection_events WHERE run_id=OLD.run_id),
        iif(OLD.run_id GLOB 'import:*','legacy_file','legacy'));
    UPDATE trend_hours SET n=n-1 WHERE axis='saved' AND (hour,origin)=
      (SELECT saved_ms/3600000,iif(origin='file','file','search') FROM collection_events WHERE run_id=OLD.run_id);
    DELETE FROM trend_hours WHERE n=0 AND hour IN (OLD.observed_ms/3600000,
      (SELECT saved_ms/3600000 FROM collection_events WHERE run_id=OLD.run_id));
  END;
`;
