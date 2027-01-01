// Migration 8. Every set of rules belongs to a single local saved search.
// A removed offer or deleted search takes its associated alerts with it.
export const alertsSchema = `
  CREATE TABLE alert_rules (
    search_id TEXT PRIMARY KEY REFERENCES saved_searches(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    rule TEXT NOT NULL CHECK(json_valid(rule))
  ) STRICT;
  CREATE TABLE alert_watch (
    search_id TEXT NOT NULL REFERENCES alert_rules(search_id) ON DELETE CASCADE,
    offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
    sample_id INTEGER REFERENCES observations(id) ON DELETE SET NULL,
    observed_ms INTEGER NOT NULL,
    state TEXT NOT NULL,
    matched INTEGER NOT NULL,
    PRIMARY KEY(search_id, offer_id)
  ) STRICT;
  CREATE INDEX alert_watch_offer ON alert_watch(offer_id);
  CREATE INDEX alert_watch_sample ON alert_watch(sample_id);

  CREATE TABLE alert_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    search_id TEXT NOT NULL REFERENCES alert_rules(search_id) ON DELETE CASCADE,
    offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
    sample_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    change_key INTEGER NOT NULL,
    created_ms INTEGER NOT NULL,
    due_ms INTEGER NOT NULL,
    read_ms INTEGER,
    title TEXT NOT NULL,
    facts TEXT NOT NULL CHECK(json_valid(facts)),
    UNIQUE(search_id, offer_id, kind, change_key)
  ) STRICT;
  CREATE INDEX alert_offer ON alert_events(offer_id);
  CREATE INDEX alert_recent ON alert_events(search_id, offer_id, kind, created_ms DESC);
  CREATE INDEX alert_deliveries ON alert_events(due_ms DESC, id DESC);

  CREATE TRIGGER alert_query_change AFTER UPDATE OF query ON saved_searches
    WHEN OLD.query <> NEW.query BEGIN
      DELETE FROM alert_rules WHERE search_id = NEW.id;
    END;
  CREATE TRIGGER alert_pause AFTER UPDATE OF enabled ON saved_searches
    WHEN NEW.enabled = 0 BEGIN
      DELETE FROM alert_events WHERE search_id = NEW.id AND due_ms > unixepoch('subsec') * 1000;
    END;
`;
