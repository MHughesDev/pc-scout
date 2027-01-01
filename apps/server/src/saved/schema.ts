// Part of the inventory migration sequence. A search owns at most one active
// window, and one checkpoint for each explicit source in that window.
export const savedSchema = `
  CREATE TABLE saved_searches (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL CHECK(owner = 'local'),
    revision INTEGER NOT NULL CHECK(revision > 0),
    format INTEGER NOT NULL,
    name TEXT NOT NULL,
    query TEXT NOT NULL CHECK(json_valid(query)),
    interval_min INTEGER NOT NULL CHECK(interval_min BETWEEN 15 AND 10080),
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    window_ms INTEGER,
    next_ms INTEGER,
    last_ms INTEGER,
    status TEXT NOT NULL,
    token TEXT,
    lease_ms INTEGER,
    CHECK((token IS NULL) = (lease_ms IS NULL)),
    CHECK(enabled = (next_ms IS NOT NULL))
  ) STRICT;
  CREATE INDEX saved_due ON saved_searches(next_ms, id) WHERE enabled = 1;
  CREATE UNIQUE INDEX saved_active_query ON saved_searches(owner, query) WHERE enabled = 1;

  CREATE TABLE saved_sources (
    search_id TEXT NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    run_id TEXT NOT NULL UNIQUE,
    retry_ms INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL,
    PRIMARY KEY (search_id, provider)
  ) STRICT;

  CREATE TABLE scheduled_requests (
    provider TEXT NOT NULL,
    sent_ms INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX scheduled_global ON scheduled_requests(sent_ms);
  CREATE INDEX scheduled_provider ON scheduled_requests(provider, sent_ms);
  CREATE TABLE scheduled_cooldowns (
    provider TEXT PRIMARY KEY,
    until_ms INTEGER NOT NULL
  ) STRICT;
`;
