// Product first receipt belongs to the canonical record, not the observation
// serving as its current evidence. Never infer this time for pre-upgrade rows.
export const trendSchema = `
  CREATE TABLE trend_products (
    product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
    origin_observation INTEGER NOT NULL,
    recorded_ms INTEGER,
    imported INTEGER
  ) STRICT;
  CREATE INDEX trend_products_recorded ON trend_products(recorded_ms, imported);
  CREATE INDEX trend_products_pending ON trend_products(origin_observation) WHERE recorded_ms IS NULL;
  CREATE TRIGGER trend_new_product AFTER INSERT ON products BEGIN
    INSERT INTO trend_products(product_id,origin_observation) VALUES(NEW.id,NEW.created_from);
  END;
  CREATE TRIGGER trend_date_product AFTER INSERT ON collection_events BEGIN
    UPDATE trend_products SET recorded_ms=NEW.saved_ms, imported=(NEW.origin='file')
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
`;
